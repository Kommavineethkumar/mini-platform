# Portal server (v1)

`mini portal [--data <dir>] [--listen 127.0.0.1:7420] [--public-url https://…] [--seed-demo]` (`--data` defaults to `<profile>/portal`). SQLite (`portal.db`, WAL) + `blobs/` for packages. On Unix the data folder is `0700` and the database `0600`; ones more open than that are closed at the next start, except a folder that already held other things. All SQL stays portable to Postgres: no SQLite-only types, `TEXT` ids, `INTEGER` unix-ms timestamps, `TEXT` JSON columns, explicit indexes, repository layer behind a trait so a Postgres implementation can be added.

Base path `/portal/v1`. Auth: `Authorization: Bearer <portal token>` (from login). Errors as CONTRACT.md § 8. Every mutating call writes an audit row.

Set `MINI_PORTAL_CA_FILE` on the host to a PEM file containing one or more private CA certificates to trust alongside the default roots for Portal connections, including event streams. Browser traffic uses its own trust settings. Restart the host after changing the file or its path.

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
| see who is away (§ Time away) | any active member except guests; each person enters only their own |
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

A JSON answer to a `GET` of 4 KB or more leaves gzip-packed when the caller sends `Accept-Encoding: gzip`, which Mini always does. Event streams, downloads and `no-store` answers leave as they are.

| Endpoint | Response |
| --- | --- |
| `GET /health` · `GET /ready` | Unauthenticated process liveness and database write readiness. `/ready` returns `{ok: true}` on success or `503` with `{ok: false}` if the write probe cannot complete within one second. A full database queue returns `429 rate_limited` with `detail.code: "database_busy"` and `Retry-After`. |
| `POST /auth/register` | `{token, user, invite}` (`invite` = the accepted invite result, or null) |
| `POST /auth/login` | `{token, user, device}` |
| `POST /auth/verify-password` | `{valid}` (`true` only for the caller's own password) |
| `POST /auth/password` · `POST /me/sessions/revoke-others` | `{ok: true, otherSessionsRevoked}` · `{ok: true, sessionsRevoked}` (how many other sessions were signed out) |
| `POST /auth/logout`, `DELETE` on workspaces/projects/templates | `{ok: true}` |
| `GET /me` | `{user, orgs:[…]}` (tree as in HOST_API contexts); `GET /me/devices` → `{devices}` |
| `GET /orgs` · `GET/POST/PATCH /orgs/{o}` | `{orgs}` · `{org}` (`{id, slug, name, logoSvg, color, createdAt, createdBy, role}`). In a `PATCH`, `logoSvg: null` and `color: null` remove them; a field left out stays as it is. `logoSvg` is an SVG under 32 KB without scripts, `color` is `#rrggbb` |
| `GET /orgs/{o}/members` · `GET/PATCH/DELETE …/members/{u}` · `POST/DELETE …/offboard` · `POST …/restore` · `POST …/password-reset` | `{members, nextCursor?}` · `{member}` |
| `GET /orgs/{o}/people?q=&cursor=&limit=` | `{people, nextCursor}` (§ Company structure) |
| `GET/PUT /orgs/{o}/profile` · `GET /orgs/{o}/profiles/{u}` · `GET /orgs/{o}/profiles?cursor=&limit=` | `{profile}` · `{profiles, nextCursor}` (§ Company structure, Profiles) |
| `GET /orgs/{o}/network` | `{generatedAt, canManage, viewerUserId, people, bots, links}` (§ Company structure) |
| `GET /orgs/{o}/invites` · `POST` · `DELETE …/{id}` | `{invites}` · `{invite, token, url}` · `{invite}` |
| `GET /orgs/{o}/invites/operations/{operationId}` | `{invite, recovered: true}` (issuing admin, no code/link) |
| `GET/POST /orgs/{o}/invites/{id}/replacement` | Metadata receipt; first successful POST also returns the new code/link |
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
| `POST /packages/{id}/unshare` | `{withdrawn, stillSharedBy}` |
| `POST /packages/{id}/use` · `GET /packages/{id}/use` | `{counted}` · `{now, weeks}` |
| `GET /packages/{id}/keeping?org=` · `POST …/keeping/{step}` · `GET /retired-apps?org=` | `{packageId, name, owner, isOwner, can, …}` · the same · `{context, items}` (§ Who looks after an app) |
| `GET /catalog` | `{context:{org, workspace, project}, items}` |
| `GET /listings/pending`, `GET /orgs/{o}/listings` | `{listings}` |
| `GET/POST /orgs/{o}/templates` · `PUT /templates/{id}` | `{templates}` · `{template}` |
| `GET /orgs/{o}/templates/effective` | `{orgId, workspaceId, items}` |
| `GET /orgs/{o}/policies` · `PUT …/{area}` · `PATCH …/{area}` · `POST …/{area}/publish` | `{policies:[{area, published, draft}]}` · `{policy}` |
| `GET /orgs/{o}/policy` | `{orgId, policies}` (published, any member; § Effective policy for members) |
| `GET /orgs/{o}/skills` · `GET …/skills/{name}` · `GET …/skills/{name}/versions` · `POST …/skills` · `DELETE …/skills/{name}` | `{skills}` · `{skill}` · `{versions}` · `{skill}` · `{ok}` (§ Team skills) |
| `GET/POST /workspaces/{ws}/skills` · `GET …/{name}?version=` · `GET …/{name}/versions` · `DELETE …/{name}` (same routes under `/projects/{p}`) | `{skills}` · `{skill}` · `{versions}` · `{ok}` |
| `GET/PUT /orgs/{o}/gateway` · `POST /orgs/{o}/gateway/meter` | `{gateway, usage, canManage, supportsConditionalSave}` · `{allowed, spentMicros, remainingMicros}` (§ Model gateway & budgets) |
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
| `GET /tasks/{id}` | `{task, standing: {scope, columnName, done}, comments, reviewedRevision}`; `standing` holds what `GET /orgs/{o}/tasks` adds to a task, except `begun` |
| `DELETE /tasks/{id}` | `{ok: true, keptUntil}` (§ Deleted tasks) |
| `GET /workspaces/{ws}/board/deleted` · `GET /projects/{p}/board/deleted` | `{tasks, days}` |
| `POST /tasks/{id}/restore` · `DELETE /tasks/{id}/deleted` | `{task}` · `{ok: true}` |
| `GET /tasks/{id}/comments` · `POST /tasks/{id}/comments` | `{comments}` · `{comment}` |
| `POST /tasks/{id}/comments/read` | `{ok}` |
| `GET /tasks/{id}/decision` · `POST /tasks/{id}/decision/versions` · `POST /tasks/{id}/decision/versions/{n}/approve\|decline` · `POST /tasks/{id}/decision/reviews` · `GET /tasks/{id}/decisions` · `GET /orgs/{o}/snapshots/{id}/decisions` | `{decision, current, versions, reviewedWork, canSuggest}` · `{version}` · `{version}` · `{review}` · `{decisions}` · `{decisions}` |
| `GET /orgs/{o}/tasks` · `GET /orgs/{o}/tasks/given` | `{tasks}` · `{tasks, more, looks}` |
| `GET /orgs/{o}/apps` | `{apps}` (§ App configuration) |
| `GET/PUT /orgs/{o}/apps/{appId}/config` · `GET/PUT /workspaces/{ws}/apps/{appId}/config` · `GET/PUT /projects/{p}/apps/{appId}/config` | config object (§ App configuration) |
| `GET/POST /orgs/{o}/board-templates` · `DELETE …/{id}` · `POST …/{id}/apply` | `{templates}` · `{template}` · `{ok}` · apply result (§ Board templates) |
| `GET /orgs/{o}/events?since=&limit=` | `{events:[{seq, ts, action, actorId, workspaceId?, projectId?, targetType?, targetId?, detail}], nextSeq, resync}` or a `text/event-stream` (§ Org events) |
| `GET/POST /orgs/{o}/snapshots` · `GET /snapshots/{id}` · `DELETE /snapshots/{id}` | `{snapshots}` · `{snapshot}` · `{snapshot}` · `{ok: true}` (§ Shared snapshots) |
| `GET/POST /workspaces/{ws}/work-orders` · `GET /work-orders/{id}` · `POST /work-orders/{id}/{step}` | `{sent, received, teams}` · `{order, duplicate}` · `{order}` · `{order, repeated}` (§ Cross-team work orders) |
| `GET /work-orders/{id}/timeline` | Shared order milestones and coverage (§ Cross-team work orders) |
| `GET/POST /work-orders/{id}/releases` · `GET /boundary-releases/{id}` · `POST /boundary-releases/{id}/{step}` | `{releases}` · `{release}` · `{release}` · `{release, repeated}` (§ Boundary releases) |
| `GET/POST /work-orders/{id}/evidence-grants` · `POST …/evidence-grants/preview` · `GET /evidence-grants/{id}` · `POST /evidence-grants/{id}/read` · `POST /evidence-grants/{id}/revoke` | `{grants}` · `{grant}` · `{preview}` · `{grant}` · `{grant, evidence, modelContext, terms}` · `{grant, repeated}` (§ Evidence grants) |
| `GET /work-orders/{id}/deliverable` · `POST /work-orders/{id}/deliverable/{step}` | `{deliverable}` · `{deliverable, repeated}` (§ Deliverables) |
| `GET/POST /orgs/{o}/release-records` · `GET /orgs/{o}/release-records/{id}[?version=]` · `POST …/{id}/items` · `…/sync` · `…/signoff` · `…/decision` | `{records}` · record view · new version · new version · sign-off · decision (§ Release decision records) |
| `GET /admin/orgs` · `GET /admin/stats` | `{orgs}` · counts object |
| `GET/PATCH /admin/settings` · `GET /setup` | `{settings}` (§ Portal settings) · `{needsOperator, openSignUp}` |
| `GET /admin/health` (operator only) | `{generatedAt, overall: "healthy"\|"attention", attention:[id], freshWithinMs, components:[{id, label, affectedWorkflow, status: "healthy"\|"degraded"\|"down"\|"stale"\|"unknown", observedAt, ageMs, detail, nextCheck}]}`; components are `signIn`, `events`, `provider`, `backup`. `stale` = not observed within `freshWithinMs`, or no event stream is open right now (no client connected is normal at night, so `events` reads `stale` with the time the last stream closed, never `down`; `down` is the event hub shut down); `unknown` = never observed (neither is `healthy`). `backup` adds `lastBackupAt`, `policyMaxAgeMs`. Backup health reads `unknown` until `tools/portal-drill/backup.py` has been run against the data directory and has written its report; it never reads `healthy` on no evidence. Signals come from live use: event-stream subscribers, gateway calls to the provider, and the `backup-report.json` the backup tool (`tools/portal-drill/backup.py`) writes beside the database |
| `PUT /admin/health/policy` (operator only) | `{backupMaxAgeHours}` (1 to 8760) → same; audited as `health.policy`. Default 24 h |
| `GET /admin/health/export` (operator only) | the health report plus `{kind: "portal-health-export", redacted: true, portalVersion, note}`; state and times only, no transcript, secret, member or organisation data; never sent anywhere automatically |

The invite `token` and `url` are returned **once**, by `POST /orgs/{o}/invites`; later reads (`GET …/invites`) never include them.

For a reviewed recipient, create may include a fresh client-generated `operationId` (16–128 ASCII letters, digits, hyphens or underscores). Keep that ID with the reviewed request. If the reply is lost, check `GET …/invites/operations/{operationId}`. It returns the current invite metadata only to the issuer, who must still be allowed to manage members. Replaying the same normalized create under the same issuer and org returns the same metadata without a code or link; different details for that operation are a conflict. An absent operation is not an invitation, and an existing accepted or revoked operation will not issue a new code. The ordinary invite list and revoke permissions are unchanged.

If the issuing administrator needs a new code for a recoverable pending invitation, explicitly POST to `…/invites/{id}/replacement` with the exact invitation ID from the receipt. This retires that invitation and issues one replacement in the same transaction, with the same recipient, grants and expiry. It will not change an already accepted invitation or recreate a revoked or expired one. For a lost replacement reply, GET the same route; replay or GET returns no code. A further replacement requires a separate explicit decision for the exact new pending invitation. Ordinary invites that were created without an operation ID cannot use this route.

Opening `/invite/{token}` previews the invited organization and workspaces. The recipient can register there or sign in with an existing account to accept, then use **Settings → Accounts and organisations → Join an organisation → Sign in** in Mini. Forward both the invite page (including its assets) and Portal API through the public reverse proxy, and omit invite URLs from proxy access logs.

Org join policy (`invite_only`, `domain_auto_join`, `domain_request`) and SSO provider metadata (OIDC/SAML configuration; full OAuth redirect handshake remains external) are managed at `GET/PUT /orgs/{o}/access` (§ Org access & SSO). First-time sign-up without an invite is `POST /auth/register` without `inviteToken` (open on a self-serve portal, refused when `MINI_PORTAL_CLOSED=1`; the first user becomes the operator).

### Two people in one form

A form that saves several values can send `base`: the values it showed for the fields it changes, under the same names. The Portal then checks each field named in `base` before it writes. When a field is no longer what `base` says, and the new value is not what is there already, it answers `409 conflict` with `detail: {reason: "field_conflict", field, current, conflicts: {field: current, …}}` and writes nothing. The form keeps what was typed, shows `current`, and saves again with `base` set to it. `null` and `""` count as the same, and so do `1` and `1.0`. Without `base` the write is made as before, and an older Portal ignores it.

| Route | What `base` holds |
| --- | --- |
| `PATCH /tasks/{id}` | task fields (§ Team board) |
| `PATCH /projects/{p}` | `name`, `description`, `status`, `targetDate`, `leadUserId`, `health` |
| `PATCH /workspaces/{ws}` | `name`, `description`, `leadUserId` |
| `PATCH /milestones/{id}` | `title`, `description`, `dueDate`, `status` |
| `PUT /orgs/{o}/access` | `joinMode`, `allowedDomains`, `ssoProvider` |
| `PUT …/apps/{appId}/config` | effective values of the keys in `values`, as shown at that level |
| `PUT /orgs/{o}/sso` | the fields of the form. For a new `clientSecret`, `updatedAt` as it was shown (`null` when nothing was saved yet): the secret itself is never sent back |
| `PUT /orgs/{o}/idp/mappings` | `mappings`, the whole list |
| `PUT /workspaces/{ws}/board`, `PUT /projects/{p}/board` | `columns` |

The description of a project or a workspace is joined line by line when two people changed different lines, as a task's notes are; only a line that both changed is refused.

Settings that are saved whole take the time of the version that was shown, in the address: `PUT /orgs/{o}/policies/{area}?expectedUpdatedAt=`, `POST /orgs/{o}/policies/{area}/publish?expectedUpdatedAt=` (`publishedAt` of the draft, or of the published policy when there is no draft) and `PUT /orgs/{o}/federation?expectedUpdatedAt=` (`updatedAt`). `0` stands for none yet. A newer version answers the same `409`, with `field: "policy"` and that version in `current`.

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
         status: pending|approved|rejected|blocked|withdrawn, requested_by, requested_at, decided_by NULL, decided_at NULL, note NULL,
         people_json NULL (user ids; NULL: everyone in the scope))
listing_notices(id, org_id, user_id, listing_id, package_id, kind: app_shared|app_review|app_decided, …, read_at NULL)
app_offers · app_retired · app_notices: who is asked to look after an app, which organisation retired it, and who is told (§ Who looks after an app)
templates(id, org_id, scope_kind: org|workspace, scope_id, name, items_json [{packageId, version?, required}], updated_by, updated_at)
policies(id, org_id, area: agent|browser|data|models|devices|publishing|dashboard, version, json, published_by, published_at, is_draft)
agent_requests(id, org_id, user_id, summary, detail_json, risk, status, routed_to_role, decided_by, decided_at, note, created_at, expires_at, allowed_for NULL)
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

On upload: verify zip structure, manifest schema, path safety, size limits, sha256; flag native code, wide `net.fetch` hosts (`*`), sensitive capabilities (`host.fs` rw, `host.process`, `vault`, `portal.api`). `scan_json = {ok, listing?, findings:[{level: info|warn|block, code, message}]}`. `block` findings refuse the upload. A manifest may declare `orgSettings` (§ App configuration); a malformed list is a `block` finding `invalid_org_settings`, a valid one an `info` finding `org_settings`. `orgSettings` is read by the portal from the raw manifest (it is not part of `mini.app/v1` yet; see CHANGE_REQUESTS).

## Endpoints

Auth and me
* `POST /auth/register {email, name, password, inviteToken?}` → `{token, user}` (first user becomes operator)
* `POST /auth/login {email, password, device?:{name, os, miniVersion}}` → `{token, user, device}`
* `POST /auth/verify-password {password}` (bearer token required) → `{valid: true|false}`. Answers whether `password` is the signed-in account's password, and nothing else. It creates no device or token and writes no audit row, and the password is never logged. A wrong password counts against the account's `login` failure budget (the same counter as `POST /auth/login`, so the two cannot be used to guess faster than one); a right one clears it. `400` when `password` is missing, `401` without a good token, `403 device_pending` for a pending device, `429` + `Retry-After` when the account or the client address is limited.
* `POST /auth/password {currentPassword, newPassword}` (bearer token required) → `{ok: true, otherSessionsRevoked}`. Changes the signed-in account's password. A wrong `currentPassword` is `401` and counts against the same `login` failure budget; a right one clears it. On success every other token of the account is deleted (those sessions are signed out) and the caller's own token stays valid; the change is audited as `auth.password_changed`. `400` when a field is missing or `newPassword` is under 8 or over 256 characters, `401` without a good token, `429` + `Retry-After` when limited.
* `POST /auth/logout`, `GET /me` → `{user, orgs:[{id,name,role,color,logoSvg, workspaces:[{id,name,role, projects:[…]}]}]}`
* `GET /me/devices`
* `POST /me/sessions/revoke-others` (bearer token required, no body) → `{ok: true, sessionsRevoked}`. Signs out every other session of the caller, on every device and browser, and keeps the one that asked. The password does not change and devices stay listed in `GET /me/devices`. Audit `auth.sessions_revoked` (`detail: {sessionsRevoked}`). `401` without a good token, `403 device_pending` for a pending device.

Organisations
* `GET /orgs` (mine), `POST /orgs {name, slug}` (operator or anyone on a self-serve portal; creator = owner; applies default template), `GET/PATCH /orgs/{org}`
* `GET /orgs/{org}/members?q=&role=&within=profile`, `PATCH /orgs/{org}/members/{user} {role?, title?, managerUserId?}`, `POST /orgs/{org}/members/{user}/offboard {transferTo, at?}`, `DELETE /orgs/{org}/members/{user}/offboard` (§ Calling off a scheduled offboarding), `DELETE /orgs/{org}/members/{user}`, `POST /orgs/{org}/members/{user}/restore` (§ Restoring a removed member); `GET /orgs/{org}/people` (§ Company structure)
* **Member pages and lookup.** Opt in with `limit` (1–200) and pass the preceding page's `nextCursor` as `cursor`, with the same filters. Matches are ordered by user ID so identical names do not collide; `nextCursor` is null on the last page. Pages reflect current membership, not a frozen snapshot. Omit `limit` for the legacy unpaged response without a cursor. `GET /orgs/{org}/members/{user}` returns `{member}` for a current member, with the same visibility as the list; it returns 404 for a missing or removed member. A guest gets names: `email` is empty in every row but their own, and `q` matches names only. The same holds wherever an answer names a person: a guest reads the name and an empty `email`, except for themself and for somebody they share another organisation with as more than a guest.
* `GET/POST /orgs/{org}/invites {email, role, workspaceIds, projectIds?, message?, expiresInDays?, operationId?}`, `DELETE /orgs/{org}/invites/{id}`; `POST /invites/accept {token}` (logged in) → membership + workspace and project memberships + template installs list
* `GET /invites/{token}/preview` (no auth) → org name, inviter (a guest's invite has no address for them), role, workspaces, projects, expiry (PM1 step 1). An invite that is accepted, revoked or expired answers with its `status` and `expiresAt` only: the other fields are empty, and `org` is a stand-in (`{id: "org", name: "your team"}`) that names nobody

Workspaces and projects
* `GET/POST /orgs/{org}/workspaces`, `GET/PATCH/DELETE /workspaces/{ws}` (`PATCH {name?, slug?, description?, leadUserId?}`), `GET/PUT/POST /workspaces/{ws}/members`, `DELETE /workspaces/{ws}/members/{user}`
* **Changing access from a list.** `POST …/members {userId, role, from?}`, `DELETE …/members/{user}?from=` and `PATCH /orgs/{org}/members/{user} {role, from?}` take the role the change was made from (`from: null` in the `POST` for somebody who was not on the list). When that is not their role any more it answers `409` with `detail: {code: "access_changed", role}` and changes nothing. Without `from` the change is made as it is.
* `GET/POST /workspaces/{ws}/projects`, `GET/PATCH/DELETE /projects/{p}`, `GET/PUT/POST /projects/{p}/members`, `DELETE /projects/{p}/members/{user}`

## Company structure

docs/design/company-and-federation.md § 1. A workspace is the team; reporting lines live on the person.

* **Title and manager.** `PATCH /orgs/{o}/members/{u}` takes any of `role`, `title` and `managerUserId` (`null` or `""` clears the last two) → `{member}`. A title is at most 80 characters on one line. `role` and `managerUserId` need an org owner or admin; a person may set their own `title`. The manager must be an active member who is not a guest (`400`, `detail.code: "manager_guest"`) and not the person (`400`, `detail.code: "manager_self"`), and the line may not loop: the chain above the proposed manager is walked, and if it reaches the person the request is `400` with `detail.code: "manager_cycle"`, `detail.chain` (the proposed manager first, the person last) and a message such as "Ana reports to Cai through Ben, so Cai cannot report to Ana." Audit `member.update` (`detail: {title, managerUserId, from}`), only when something changed. Members in `GET /orgs/{o}/members` carry `title` and `managerUserId`, except to guests.
* **Calling off a scheduled offboarding.** With `at` in the future, `POST …/offboard` ends the person's access to the organisation at once and leaves the rest (places, devices, sign-ins, apps, reports) as it is until `at`. Until then `DELETE /orgs/{org}/members/{user}/offboard` (org owner/admin; for an owner, an owner) puts them back as they were: `200 {member}`, active, audited once as `member.restore` with `detail.calledOff`. For an active member it is `200` and changes nothing; once they are removed it is `409 {code: "already_removed"}`.
* **Restoring a removed member.** `POST /orgs/{org}/members/{user}/restore` (org owner/admin) returns `200 {member}` (the same shape as the members list) and audits `member.restore` once. Removal keeps the person's row (`status: removed`, `offboardAt`, `role`), so for `RESTORE_WINDOW_DAYS` = 30 days after `offboardAt` they can be brought back with their previous role, active, with no `offboardAt` or `transferTo`. Nothing else comes back: workspace and project seats, places in channels, tokens, devices, reporting line and transferred packages stay as removal left them; the person signs in again and is added to workspaces afresh. Only an owner (or the operator) may restore an owner: `403 "Only an owner can restore an owner."`. Restoring an active member is `200` with no second audit row. A member still `offboarding` gets `409 {code: "not_removed"}`; one removed more than 30 days ago gets `409 {code: "restore_window_passed", restoreUntil}`; an unknown user `404`. `GET /orgs/{org}/members?status=removed` lists the people who can still be restored (inside the window; a guest gets an empty list): each member row plus `removedAt`, `restoreUntil` and `daysLeft` (whole days, rounded up). The default list is unchanged.
* **Resetting a member's password.** `POST /orgs/{org}/members/{user}/password-reset` (org owner, or the operator) returns `200 {code, expiresAt, email}`: a one-time recovery code, valid for 24 hours, that the member redeems at `POST /auth/recover` (the Connect form's "Forgot password" mode). The code is stored hashed; issuing another replaces it. Nothing else changes until it is redeemed, and redeeming signs the member out everywhere. Audited as `auth.recovery_issued` with `detail: {channel: "org_owner"}`. The rules below are asked again when the code is used: once the owner who made it is no longer an owner, or the member is also in an org they do not own, it is `401` like an expired one. Refusals: a non-owner `403`; your own account `400` (use `POST /auth/password`); a member who is not active `404`; the portal operator `403` (server console only); someone who is also an active member of another org the caller does not own `403`, so one org cannot take over an account another org relies on; an account that signs in through an identity provider `400`.
* **Leaving.** When a manager leaves the org (offboarding completes, removal, an access review), the people who reported to them report to that manager's manager, or to nobody; audit `member.reports` (`detail: {reports, to}`). The person's own line is dropped. Removal also ends the remote sessions their devices or sign-ins had started on this portal, within a minute, and revokes the org's open invites to that person and the ones they sent (`invite.revoke`; the portal operator's stay), and ends their portfolio seats. An offboarding with a later `at` revokes the open invites to them and the ones they sent at once, so one sent after that is what calls it off. A new role does the same with the invites a person sent that they could no longer send: all of them when they are no longer an admin, those for an owner when they are no longer an owner.
* **People directory.** `GET /orgs/{o}/people?q=&cursor=&limit=` → `{people, nextCursor}`: active members ordered by user id, `limit` 1–500 (default 200), `cursor` the `nextCursor` of the page before (`null` on the last page). Each is `{userId, name, email, role, title, managerUserId, reports, teams:[{workspaceId, name, role, lead}]}`: `reports` counts direct reports, `teams` are the workspaces the caller can see. Any active member may read it; a guest gets `{userId, name}` only, and `q` matches names only (otherwise name, email or title).
* **Profiles.** What people say about themselves, all of it optional and written by nobody but them. `GET /orgs/{o}/profile` is one's own, `GET /orgs/{o}/profiles/{u}` another member's → `{profile: {userId, about, help: [text], languages: [text], zone, notedZone, hours: {from, to} | null, updatedAt}}`; `hours` are minutes of their day in `zone`, Monday to Friday, and may run past midnight. One's own also has `canSetHours`. `GET /orgs/{o}/profiles` lists everybody who says something, by user id, each with `name` and without `about`.
  * `PUT /orgs/{o}/profile {about, help, languages, zone, hours, from?}` replaces it whole → `{profile}`. At most 600 characters about oneself, 12 things to help with and 8 languages of 40 characters each; `hours` need a `zone`. `from` is the `updatedAt` it was written from: `409` with `detail.code: "profile_changed"` when it is another one now. Audited as `member.profile` with which parts changed and never their words.
  * **Hours and time zone have one home:** the `core/about` room of each workspace the person is in and may write in (entry `about-<userId>`), which "Meet your team", Schedule and the agent's team times read. A save writes them there with `hoursFrom: "profile"` and leaves what else the entry says; joining another workspace brings them along, from the workspaces they are still in; a change made in "Meet your team" is what the profile shows next. Without a workspace there is nowhere to keep them (`canSetHours: false`). `notedZone` is the zone Mini noted for their computer, only where they chose none and the reader shares a workspace with them.
  * **Finding people by them.** `GET /orgs/{o}/people?q=`, and `GET /orgs/{o}/members?q=&within=profile`, also match titles, what people can help with and their languages; every word typed must be somewhere in one person. Whoever only their profile brought up has `found: {kind: "help" | "language", text}`.
  * **Guests** read and write their own and no one else's (`403`), find people by name alone, and are not told hours that came from a profile in the `core/about` room either.
* **People network.** `GET /orgs/{o}/network` → `{generatedAt, canManage, viewerUserId, people, bots, links}`, read-only, for any active member; a guest gets `403`. `canManage` is whether the caller may change someone's `managerUserId` (`PATCH …/members/{u}`). `people` are every active member, `{userId, name, email, title, role, managerUserId, teams:[{id, name}], joinedAt}` (`teams` the workspaces the caller can see). `bots` are the registered bots the caller finds in `GET /orgs/{o}/bots/members` too (their own, and while bots are shared the others' that take work from them), `{address, name, role, ownerUserId, workspaceId, workspaceName, acceptsFrom, createdAt, work, score, worksOn, badges, recent}`: `work` is `{running, queued, waiting, done7, done30, done90, failed90, lastActiveAt}` (a claim counts as running, `waiting_owner` as waiting); `score` is `{value, trust, tier, level, rank, nextLevelAt, parts:[{label, points}], explain}` — `value` = finished tasks ×2 in the last 7 days, ×1 in 8–30, ×½ in 31–90, plus ½ per task it handed to another bot that got finished, minus 2 per failure in 90 days, floored at 0 and to one decimal; `trust` = round(100·(done90+1)/(done90+failed90+2)); `tier` is `cold` with no activity in 30 days, else `strong` (trust ≥ 90 and done30 ≥ 8), `good` (trust ≥ 75) or `weak`; `level`/`rank` climb Intern 0 · Associate 5 · Specialist 15 · Senior 30 · Lead 60 · Principal 100 · Distinguished 160 (`nextLevelAt` `null` at the top); `parts` lists only the non-zero kinds. `badges` are always all five, `{id, label, earned}`: `first_task`, `ten_done` (in 90 days), `streak_5` (finished something on 5 consecutive days), `team_player` (in a link either way), `clean_week` (≥ 3 done and none failed in 7 days). `worksOn` is the top 4 projects or workspaces of its tasks, `{kind, id, name, count}`; `recent` its last 5 tasks with work, `{taskId, title, state, at}`. `links` are `{id, from, to, kind:"delegates", count90, lastAt, live, state, latest}`, one per pair of those bots where a task assigned to `to` has a parent assigned to `from`: `live` while any such task is claimed or running, `state` the most active of them (`running` › `queued` › `waiting` › `idle`), `latest` the newest `{taskId, title, state, at}`. Counts and scores cover every task of the org; titles (`latest`, `recent`, `worksOn` names) appear only where the caller can read the task (`latest` is then `null`, the others leave it out). A task's finish time is its `updated_at`, the last move of its work.
* **Teams.** `PATCH /workspaces/{ws}` takes `description` (at most 2000 characters) and `leadUserId` (an active member of the workspace, or `null`), for a workspace admin or an org owner or admin. Workspaces carry `description` and `leadUserId`. A workspace lead who leaves the workspace or the org is cleared, as is a project lead who is taken off the project or can no longer see it (audit `workspace.update` / `project.update` with `detail.leadLeft`).
* **Staffing.** `POST /workspaces/{ws}/members {userId, role}` and `POST /projects/{p}/members {userId, role}` add one person or change their role; `DELETE …/members/{userId}` removes one. Each answers `{members}` with `200`; asking for what is already there changes nothing and writes no audit row (`workspace.members` / `project.members`, `detail: {userId, role, from}`). The same people as for `PUT` may call them (workspace admin or org admin; project manager, workspace admin or org admin). `PUT` still replaces the whole list.
* **Invites.** `projectIds` on `POST /orgs/{o}/invites`: each project must be in this org and in one of the invited workspaces or visible to the inviter (`400` otherwise). Accepting adds the person to each as a project `member` (an existing role is kept). The invite, its preview and the accept answer list them (`projectIds`; `projects:[{id, name, workspaceId}]`).
* **Assigning a report.** See § Team board, assignee.

Packages and catalog
* `POST /packages` — multipart: `file` (.minipkg), `scopeKind`, `scopeId?`, `availability?`, `people?` (user ids, comma separated) → creates package (if new; publisher = caller), version, scan, and a listing with status `approved` for `user` scope, else `pending` (auto-approved if the caller can approve that scope, or shares their own app in their own workspace, see `memberShare`).
* `GET /packages/{id}`, `GET /packages/{id}/versions`, `GET /packages/{id}/versions/{v}/download` → bytes (auth: caller can see a listing of it or is publisher; one who left the org the app belongs to: only the versions they uploaded)
* Block semantics: `decide {decision: "block"}` marks **that listing** `blocked` and nothing else. The same version stays listed and downloadable through listings in other scopes (other orgs, public); the blocked scope cannot list it again. Only the portal operator can block a version everywhere (see Operator).
* Package ids are claimed by their first publisher. Nobody else can publish a new version of that id (`409 conflict`) or list its versions elsewhere. A package whose first listing was in an org, workspace or project scope is **org-owned** (`packages.publisher_org_id`): its publisher and any other *active* member of that org with publish rights can publish new versions into scopes of that org (the usual approval routing still applies). A member who left the org (including the original publisher) loses that right; user and public scope releases of an org-owned package stay with the publisher.
* `GET /catalog?org=&workspace=&project=&q=` → approved listings visible in that context (public + org + workspace + project + the caller's own `user` listings), latest approved version per package, with `availability` and `scope`. An item carries `listing: {summary?, whatsNew?}` when the package's own `listing/listing.json` says so (140 and 600 characters at most, no control characters), so an offered update can say what is new before it is taken; without it the key is absent.
* `GET /listings/pending?org=` → listings the caller can decide (PA6, UF8); `POST /listings/{id}/decide {decision: approve|reject|block, note?, availability?, acknowledged?}`; `POST /listings/{id}/withdraw` (requester)
* **For chosen people** (`docs/design/builder-share.md`). A workspace or project listing may name who it is for: `people: [userId]`, 1 to 50, each able to see the scope now (`400` with `reason: "not_here"` otherwise), and never with `availability: required`. Only those people, the requester and whoever may decide on it see it in the catalogue, search and downloads. The listing approved last for a package in a scope says who the package is for there, older versions included. A listing carries `people: [{id, name, email}] | null`; a catalogue item for chosen people carries `forPeople: true`. `GET /health` lists `listing.people` in `features`: a client must see it before it names anyone, because an older Portal ignores the field.
* <a id="styles-and-the-vibe-check"></a>**Styles and the vibe check** (`docs/design/builder-styles.md`). The settings `styles`, `defaultStyle` and `vibeCheck` of `dev.mini.builder` (see App configuration) are read and checked by the portal: at most 12 styles a level, 12 rules a style; a workspace or project adds to the styles above it, and of the checks asked for at each level the strictest counts. `vibeCheck` is `{mode: off|maker|admin|bot, bot?, whenClear?: publish|wait, mustPass?: true}`, and `bot` must be the caller's own, a member of that place.
  * `GET /vibe?scopeKind=&scopeId=` → `{check, guide, decides}` for a place the caller can share in: what it asks for, the style people start with, and whether the caller can clear an app there.
  * `POST /packages` (multipart field `vibe`) and `POST /packages/{id}/versions/{v}/listings` (`vibe`) take `{result, confirmed, note?}`: what a check found and that the person has seen it. Where a check is asked for and this does not satisfy it, the listing is `pending`.
  * `POST /listings/{id}/vibe {as: "admin"|"bot", sha256, result}` keeps a check with a listing that waits. `sha256` must be the listing's (`409` otherwise). `as: "bot"` counts only from the owner of the bot that the place named, and may let the listing in where the place says `publish` and nothing below holds it back.
  * With `mustPass` a listing goes in only with a check that is clear in every rule of the style as it is now: the caller's own where the mode is `maker` or the caller may clear apps there, else an admin's or the bot's. Anything else is `403` with `detail.reason: "vibe_must_pass"`, for `decide` too. A bot's check that found something sends the listing back (`rejected`, `held: "failed"`, a note with what to change); the next version is not held for it. A level below cannot turn it off.
  * `GET /orgs/{org}/vibe/work` → listings that wait for a bot of the caller's.
  * `decide` takes `vibe: "cleared"|"skipped"`, which the audit row keeps.
  * A listing carries `vibe: {check, checks, waitsFor?, held?, passes?, guide}` for whoever may decide on it and whoever asked, and `vibe: null` for anybody else, in the versions of an app and in the list of a project alike. The verdict is worked out by the portal from the items, never taken from the caller. `held` says why a bot left it to an admin: `look`, `unchecked`, `wait`, `own`, `refused`, `access`, `required`, or `failed` when it was sent back. `passes` is there with `mustPass`.
  * `GET /health` lists `listing.vibe` in `features`.
* `POST /packages/{id}/unshare {scopeKind, scopeId}` → `{withdrawn, stillSharedBy}`: withdraws every approved and pending listing the caller made of that package in that scope. `stillSharedBy` names others who still share it there.
* **Whether an app is used** (`features` has `app.use`): how many people opened a shared app in a week, never who.
  * `POST /packages/{id}/use` (no body) → `{counted}`: the caller opened it today. Somebody who can see an approved listing of it in an organisation, workspace or project counts, once a week however often it is sent; for anybody else it is `404`. The publisher's own opens answer `{counted: false}`.
  * `GET /packages/{id}/use` → `{now, weeks}`, for its publisher only (`404` for everybody else). Each is `{from, people}`, or `{from, few: true}` when one or two people opened it; `from` is the Monday it starts on (UTC, unix ms). `now` is this week up to yesterday, null on a Monday; `weeks` are up to 12 weeks before, the newest first.
  * A week that runs is kept as marks made with a secret of that week, which say nobody's name. When it is over, the marks and the secret are deleted and the number stays.
* **Who looks after an app** (`docs/design/builder-share.md`). A package's publisher is its owner. All of it is for one organisation, `org`, and for its members only; `GET /health` lists `app.keeping`.
  * `GET /packages/{id}/keeping?org=` → `{packageId, name, owner: {id, name, here}, isOwner, can: {handOver, take, answer, retire, bringBack}, blocked?, retired?, offer?, people?}`, for whoever may see the app there, else `404`. `here`: the owner is still a member. `blocked` says why it cannot change hands (it is also shared elsewhere). `offer` (`{to, by, at, note, mine}`) is for the one who is asked and whoever may hand it over. With `people=1`, `people` has who could look after it, for whoever may hand it over.
  * `POST /packages/{id}/keeping/{step} {org, to?, note?, instead?}` → the same. `offer` (`to`, `note`) asks an active member who can share its updates everywhere it is shared (else `400`, `detail.reason: "not_able"`); a new one takes the place of the last. `accept` and `decline` are the asked one's alone (`404` for anyone else), `take_back` for whoever may hand it over, `take` for an admin of every place it is shared in. `retire` (`note` is the reason, `instead` another package that people there can get) and `bring_back` are for the owner, and for an admin of every place.
  * When it changes hands, the publisher and the requester of its approved listings become the new owner. The id, the versions and the bytes do not change. A new version from anybody else is `pending`, as before.
  * A retired app is not in `GET /catalog`, and a new version or listing in that organisation is `409` with `detail.reason: "app_retired"`. It can still be downloaded by whoever it was shared with. `GET /retired-apps?org=&workspace=&project=` → `{context, items}`: catalogue items with `retired: {at, by, reason, instead?}`. `instead` is there only when the reader can get that app too.
  * Offboarding with `transferTo` passes the leaver's apps on; without it, the admins of the places are told.
  * Audit: `package.offer`, `package.offer_end`, `package.pass`, `package.retire`, `package.bring_back`.
* Project listings carry a review gate (P46-WS1), held by the portal; org, workspace, user and public listings are unchanged.
  * `reject` needs a non-empty `note` (`400 invalid_input`).
  * `approve` needs `acknowledged: [capabilityId]` naming every capability that is new or widened against the newest approved version of the same package in that project (an operator-blocked version does not count; with none, every capability is new). Widened means a host or root that version did not list, or `mode: "rw"` where it did not write; absent `hosts` or `roots` count as none. Narrowing or dropping needs nothing; extra ids are accepted. Otherwise `400 invalid_input` naming the ids, `detail: {missing: [id], against: version|null}`. The audit row `listing.approve` stores `acknowledged` and `against`.
  * Approve or reject by the person who requested the listing is `403`.
  * `GET /listings/pending?scope=project&project={id}` (`scope` may be left out; `org`, if given, must be the project's) → every pending listing of that project, for anyone who can see the project (`404` otherwise). Read only: deciding still needs approval rights. Such a person may also download a pending project listing's version, to try it.
  * Policy area `publishing` takes `reviewOwnPublish: bool` (`400` if not a boolean). When published as `true`, a publish into a project by someone who could approve it is `pending` instead of auto-approved, so another approver decides it.
* **A member's own app in their own workspace** (D26, D31, D154): a workspace listing by someone who may publish there is approved at once, unless the org's published `publishing` policy says `memberShare: false` (`400` if not a boolean; absent means on). Never for `availability: required`, another workspace, the org or the public, nor for a new version of an app someone else made. Approvers still see it and can `block` it; after a `reject` or `block` there, the app waits for an approver again until one says yes. `GET /workspaces/{ws}/members` and `GET /projects/{p}/members` answer `mayShareAlone` for the caller; the audit row says `memberShare: true`.
* `GET /orgs/{org}/listings?status=`

Templates, policies, audit, devices, agent requests
* `GET/POST /orgs/{org}/templates`, `PUT/DELETE /templates/{id}`; `GET /orgs/{org}/templates/effective?workspace=` → apps to install for a member on join/switch. The list has the org's own templates and those of the workspaces the caller can open
* `GET /orgs/{org}/policies`, `PUT /orgs/{org}/policies/{area}` (draft), `POST /orgs/{org}/policies/{area}/publish`. `draft` is `null` for anyone who cannot edit policies
* `PATCH /orgs/{org}/policies/{area}` `{<key>: value, …}` → `{policy}`: changes only these keys of the policy in force and publishes at once, for a single switch such as **Members share their own apps** in Settings (`publishing.memberShare`). Same right as publishing (org owner or admin). A draft is not published: it keeps its other edits and takes the same keys. Nothing new is published when the keys already have these values. Offered where `GET /health` lists the feature `policy.keys`.
* Agent policy impact preview (Prompt 57; admins with `EditPolicies`, `agent` area only; simulation: nothing is dispatched and no policy changes):
  * `POST /orgs/{org}/policies/agent/previews` body `{ teams?, workOrders? }` (both optional; sample fixtures when omitted: `teams: [{id, label, role?, rules:[{action, appliesTo?, decision, routeTo?, slaMinutes?}]}]`, `workOrders: [{id, teamId, state: "queued"|"running", action, input?}]`) → `{ preview: {id, orgId, area, draftHash, draftVersion, baseVersion, createdBy, createdAt, freshness: "fresh"|"draft_changed"|"draft_gone"|"baseline_moved", stale}, report: {teams:[{teamId, label, role, current:[RuleView], proposed:[RuleView]}], queued:[Case], running:[Case], unevaluated:[orderId], counts:{unchanged, becomesBlocked, newlyAllowed, approverChanged}, warnings:[{code, message}]} }`. `Case` = `{orderId, teamId, state, action, change: "unchanged"|"becomes_blocked"|"newly_allowed"|"approver_changed", current, proposed, guidance, freshAuthorizationRequired}`; `current`/`proposed` = `{decision: {kind: "allowed"|"member"|"blocked"|"admin", route_to?, sla_minutes?}, deciding: {source: "org"|"team"|"none", rule}, conflict?}`. 404 when there is no draft; 400 for malformed fixtures.
  * `GET /orgs/{org}/policies/agent/previews/{id}?team=` → the same shape, with `freshness` recomputed now; `team` narrows the report to one team's own rules and orders.
  * `POST /orgs/{org}/policies/agent/previews/{id}/publish` → `{ policy, freshAuthorizationRequired: [{orderId, teamId, state, action, change}] }`. `409 conflict` (`detail.freshness`) when the draft was edited, discarded or the published version moved after the preview; nothing is published. The plain `POST …/{area}/publish` is unchanged.
* `GET /orgs/{org}/audit?actor=&action=&since=&limit=`
* `GET /orgs/{org}/events?since=&limit=` — the live change feed for members (§ Org events); `POST/GET /orgs/{org}/snapshots`, `GET/DELETE /snapshots/{id}` — shared snapshots (§ Shared snapshots)
* `GET /orgs/{org}/devices`, `POST /orgs/{org}/devices/{id}/approve|revoke`. Of somebody removed from the org the list keeps only the devices revoked with them, and approving or revoking theirs is `404`. Device status is enforced on every request (see "Device approval" below).
* `POST /orgs/{org}/agent-requests` (from a member's host when policy routes to admins), `GET /orgs/{org}/agent-requests?status=`, `POST /agent-requests/{id}/decide`
  * `decide {decision: allow|allow_once|allow_task|deny, note?}`. An allowed request carries `allowedFor: "once" | "task"`. `allow_task` is taken only when the card the host sent (`detail.card`) offers a task yes (an offer with `id: "task"`) and is neither blocked nor flagged `injection` or `stained`; otherwise it is `400 invalid_input` with `reason: "task_not_offered"`. `allow_always` (older clients) is stored as `once`: an admin never makes a lasting rule on a member's Mac (TRUST-SPEC.md 5.11, T7). The host reads `allowedFor` and gives only the task yes its own card offers.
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

Project managers can opt in through the Team board app's project configuration by saving project-local `columns` and `reviewWorkflow: {reviewColumn, doneColumn, reviewerId, requireExactReview?}` together. Column references are stable IDs, not labels or positions. The reviewer must be an active org member who can write tasks on this project. Set the rule to `null` to turn it off. Templates cannot replace the review board's pinned configuration while the rule is enabled.

The board reports `reviewWorkflow` (including the Portal's opaque `revision`) or `null`. Send that revision as `workflowRevision` when moving a task to Done through PATCH or the move endpoint. A missing or stale revision for that transition is `409 stale_workflow`; skipping the configured review column or creating directly in Done is `409 review_required`. Another teammate is `403 reviewer_required`, and `via` actions still cannot finish on behalf of a reviewer. These rules do not replace dependency gates or agent approvals. Use the configured Done column for milestone, dependency and portfolio completion when enabled; other boards still use the last column.

On a project with `requireExactReview: true`, both completion routes also require `reviewedRevision` (`409 exact_review_required`) and refuse content edits in the same completion (`409 review_separate_edits`). Save edits while the task is in Review, then read and close that version. Legacy settings that omit the flag leave its existing value alone; the default on new rules is false. Changing the flag rotates the workflow revision, so a decision reviewed under the previous rule is not carried forward. A board advertising `exactReviewVersion: 1` also accepts `expectedRevision` inside a review workflow setting update. Supply the rule revision shown when editing began (or `"none"` if no rule exists); Portal rejects an update from a stale settings sheet instead of overwriting a teammate's rule.

A completion that supplies the exact task and workflow revisions, without also editing task content, records `task.review.complete` in the same transaction. Audit readers can see who closed the task and which revisions they reviewed, without notes, comments, or attachments. The separate record is not published to the change feed or queued for webhooks; ordinary move events are unchanged. A missing revision on a legacy client does not create a review record.

After a lost response, `GET /tasks/{id}/completion-receipt?taskRevision=…&workflowRevision=…` checks the signed-in reader's exact review without retrying the move. The response is `{column, receipt: {recordedAt} | null}`; `column` is current, while a receipt proves that reader's review was recorded, not which window submitted it. Done with no receipt does not establish who closed the task. This requires current task read access and does not grant access to the audit log.

A published assigned Agent text plan can be read by the named reviewer via `GET /tasks/{id}/assigned-agent/review-plan`. When this review advertises `supportsChangeRequests: true`, that reviewer can explicitly submit `POST /tasks/{id}/assigned-agent/review-plan/{result}/request-changes` with the exact `planDigest`, `workflowRevision`, `reviewedRevision`, `acknowledgment: "text-plan-changes"`, and 1–2,000 bytes of plain-text `feedback`. Portal records only this decision; it does not move the card, complete work, rerun an Agent or notify anyone. Sign-off and requesting changes cannot both be recorded for the same plan. The uncached `GET` on the same path returns the exact immutable receipt to the original author and named reviewer, subject to current task access and active organization membership. It includes the task/result IDs, digest, both revisions, reviewer, recording time, and feedback, not the plan output. The reviewer can repeat the exact submission to recover its receipt; different input cannot replace it.

The original and still-current assignee can prepare a successor to a plan that received changes using read-only `POST /tasks/{id}/assigned-agent/admissions/{operation}/revision-preview`. Supply the original `resultId`, `planDigest`, `workflowRevision`, `reviewedRevision`, exact `feedbackRecordedAt`, and a distinct lowercase SHA-256 `replacementDigest`. Portal rechecks the original admission, current card and assigned reviewer, and returns a metadata-only `preview` and `previewDigest` bound to that feedback and proposed replacement. It does not accept plan content, store it, grant publication, change a task, or create another Agent admission.

The author may explicitly save that replacement privately using `POST /tasks/{id}/assigned-agent/admissions/{operation}/revision-draft` with `{review, previewDigest, output}`, where `review` is the exact preview input and `output` is the revised text, no more than 16,000 bytes. Portal checks the submitted text's digest, rejects detected credentials, and rechecks the preview against the current review before creating its one private record. `GET` on the same route returns `{receipt, draft: {output}}` only to the original authorized author. An exact repeated save recovers the same receipt, never publishing anything; another draft cannot replace it silently. The named reviewer still sees the original plan and feedback until a separate publication is recorded.

The author can publish the exact saved revision with `POST /tasks/{id}/assigned-agent/admissions/{operation}/revision-publication` using `{review, draftId, previewDigest, acknowledgment: "publish-text-revision-only"}`. Portal rechecks current review scope and the exact stored draft before recording one publication. The original author's uncached `GET` on that route returns an immutable metadata receipt; an identical repeat returns it without publishing again. The named current reviewer can read the published version via uncached `GET /tasks/{id}/assigned-agent/review-plan/{result}/published-revision`, with the original result ID in the path. This is separate from the original plan and its feedback. The revised text is not visible before publication, and reading it does not approve it or close the task.

When the published revision advertises `supportsRevisionDecision: true`, the named reviewer may explicitly decide it using `POST /tasks/{id}/assigned-agent/review-plan/{result}/published-revision/{draft}/decision`. Supply the exact revised `planDigest`, `workflowRevision`, and `reviewedRevision`, and either `decision: "signed-off"` with `acknowledgment: "revised-text-plan-only"` and no feedback, or `decision: "changes-requested"` with `acknowledgment: "revised-text-plan-changes"` and 1–2,000 bytes of plain-text `feedback`. Only one decision can win, independently of the original plan. The author and named reviewer with current task access can read the exact private receipt with uncached `GET` on the same path. An identical repeated decision returns the receipt; a conflicting one cannot replace it. Neither decision changes the card, runs Agent or creates another revision.

For a current exact project review with a change request on its assigned plan, the named reviewer’s task detail also includes `assignedPlanCompletion`. Its status is `awaiting-publication`, `awaiting-decision`, `changes-requested`, or `signed-off`. Only `signed-off` includes a separate `reviewedRevision`: submit this value as the ordinary `reviewedRevision` on the explicit move to Done, alongside the current workflow revision. The regular `completionReviewedRevision` remains the plan’s review binding and cannot close a card with requested changes. Portal verifies the signed draft and decision again in the move transaction. Use the exact submitted revision to read the separate reviewer-only completion receipt. Task details do not expose this decision status to other members, or carry plan text or feedback in the completion field. Tasks without a current assigned-plan change request retain the normal completion path.

The current assignee can check a potential next version with `POST /tasks/{id}/assigned-agent/admissions/{operation}/successor-preview`. Send `originalResultId`, the exact published version 2 `parentId` and `parentDigest`, `workflowRevision`, `reviewedRevision`, the version 2 change request's `decisionRecordedAt`, and a different lowercase SHA-256 `replacementDigest`. This private metadata-only read requires the original admission, current author and reviewer, and an exact recorded change request on the parent. It returns a version 3 preview and its own digest without plan text or reviewer feedback. It does not reserve, save, publish, approve, move the card, or start Agent.

For that exact parent, use `POST /tasks/{id}/assigned-agent/admissions/{operation}/successor-drafts/{parent}` with the same `review` input, `previewDigest`, explicit `acknowledgment: "save-private-successor-only"` and bounded plain-text `output`. Portal verifies the text hash and current preview, rejects detected credentials, and saves only one immutable private child. An identical submission during the current review returns its receipt; a different candidate cannot replace it. The original admitted author with task access can recover the exact draft with private, uncached `GET` on that path, including after restart or after the review changes. A draft does not share the text or enable a new decision.

Publish the saved version 3 with `POST /tasks/{id}/assigned-agent/admissions/{operation}/successor-drafts/{parent}/publication`, supplying `review`, `previewDigest`, the exact `draftId`, and `acknowledgment: "publish-text-successor-only"`. Portal rechecks the current owner, parent change request and named review for a fresh publication. The same submission recovers the original metadata-only receipt; it is also readable with private `GET` on that path. The current named reviewer can explicitly read only the published successor with `GET /tasks/{id}/assigned-agent/review-plan/{result}/published-revision/{parent}/successor`. This version 3 response does not change the version 2 decision or authorize closing the task.

When `supportsRevisionDecision` is true, the named reviewer can record the exact successor's independent decision with `POST /tasks/{id}/assigned-agent/review-plan/{result}/published-revision/{parent}/successor/{child}/decision`. Include the version 3 `planDigest`, `workflowRevision`, and `reviewedRevision` and either `decision: "signed-off"` with `acknowledgment: "successor-text-plan-only"` or `decision: "changes-requested"` with `acknowledgment: "successor-text-plan-changes"` and a bounded plain-text `feedback` note. Only one decision is recorded; an exact retry recovers it, and the original author and reviewer can read the private receipt with `GET` on the same path. After version 3 is published it, not version 2, controls `assignedPlanCompletion`. Only version 3 sign-off yields a new exact completion revision, for a separate explicit Done move. Sign-off alone never moves the card.

Endpoints (base `/portal/v1`, `Authorization: Bearer`):

* `GET /workspaces/{ws}/board` · `GET /projects/{p}/board` → `{board, tasks, people, can}`. Query filters: `assignee` (`me`; `mybots`, the caller's bots; `bots`, any bot and the free-text agents from before addresses; `unassigned`, neither; or an address; `agents` and `agent:<name>` are read for one more release), `column` (column id), `label`, `milestone` (milestone id or `none`), `q` (words in title or notes). `field=<field id or name>:<value>` keeps tasks whose custom field has that value (select: option id or label; person: user id, name or email; checkbox: `yes`/`no`; text: contains; `none` or an empty value: no value); an unknown field or a malformed `field` is `400`. `board` is `{id, orgId, workspace:{id,name}, project:{id,name}|null, workspaceId, projectId, columns:[{id,name}], fields:[Field], cardFields:[fieldId], template, onboarded, sources, createdAt, updatedAt}`, where `columns`, `fields`, `cardFields`, `template` and `onboarded` are the **effective** values and `sources` says where each came from (`default`, `org`, `workspace` or `project`); `tasks` are ordered by column, then `order`; `people` is `[{id, name, email, role}]`, the people tasks can be assigned to; `can` is `{write, delete, columns, force, levels:{org, workspace, project}}` for the caller (`delete` means "may delete any task", i.e. workspace admin; the creator may always delete their own when `write`; `columns` is "may change this board's setup at its own level"; `force` is "may move a task past its unfinished blockers", i.e. `write` and manages the board: org owner/admin, workspace admin, or the project's manager on a project board; `levels` says at which levels the caller may write the board's config).
* `PUT /workspaces/{ws}/board` · `PUT /projects/{p}/board` `{columns:[{id?, name}]}` → `{board}`. Kept for compatibility: it writes the `columns` key of the board's own level (workspace or project) through the app configuration. 1–8 columns, names 1–40 characters and unique; a column with an `id` keeps its tasks (rename or reorder), one without gets a new id. Removing a column that still has tasks is `409 conflict` (`detail.reason: "columns_in_use"`, with the columns and task counts). Writes at the org or workspace level are checked the same way against every board that would use the new columns.
* `POST /workspaces/{ws}/tasks` · `POST /projects/{p}/tasks` `{title, notes?, column?, assignee?, assigneeLabel?, due?, milestoneId?, labels?, fields?, via?, viaApp?, clientId?}` → `{task}`. `clientId` is the caller's own key for the task (1 to 128 bytes): the same request sent again with it, after an answer that was lost, returns that task as it stands now, and the key with another title, notes, parent or board is `409 client_id_reused`. `viaApp` (only with `via`) is the id of the app writing, as the caller's host knows it (`dev.mini.capital`): a bot's owner can let that app's tasks start on their own (§ Bots that take work); never an agent's own name for itself. The task goes to the end of `column` (default: the first column). A milestone must belong to the same workspace and either be workspace-wide or belong to this project.
* `GET /tasks/{id}` → `{task, comments, reviewedRevision}`.
* `POST /tasks/{id}/assigned-agent/preflight` `{orgId, workspaceId, projectId, boardId, assigneeId, reviewedRevision}` → `{verified: true}`. For a shared card assigned to one named human, send the exact IDs and revision read when opening the draft (use `projectId: null` for workspace-level cards). Portal checks current read/write access, current local human assignee, risk approval and the signed-in person's reviewed revision. A successful check is read-only, not a reservation, dispatch permission, or result receipt. If anything changes, obtain a new reviewed draft rather than refreshing the revision and submitting silently.
* `POST /tasks/{id}/assigned-agent/admissions` with `{assignment, operationId, intentDigest}` accepts the same exact assignment object, a 16–128 character client operation ID, and a lowercase SHA-256 digest of the reviewed request. The client must freeze the exact instructions and model/capability choices before hashing; no instruction text is needed in the admission row. Reusing an operation for a different digest is a conflict. The current check and durable admission run in one write transaction. One reviewed revision admits at most one attempt; only the first successful response sets `newAdmission: true`, and neither a replay nor a different operation on that revision authorizes a second start. `GET /tasks/{id}/assigned-agent/admissions/{operationId}` is a receipt lookup for that signed-in originator with current task read access, even if the assignee subsequently changed. It is always `newAdmission: false` and describes the actual run outcome as unconfirmed. Admission does not start a model, reserve workspace access indefinitely, submit a result, or move the card.
* `POST /tasks/{id}/assigned-agent/admissions/{operationId}/result` with `{assignment, admissionId, intentDigest, output}` privately saves one reviewed text plan under that exact start. Portal checks the current assignment again in the write transaction; only the author with current task write access can save. `output` is bounded to 16,000 bytes and checked for likely secrets. Exact replay returns the same result; different text cannot replace it. `GET` on the same route reads the private plan only as its author with current task read access. This does not notify teammates, move the card, attest that work ran, or count as a review.
* `POST /tasks/{id}/assigned-agent/admissions/{operationId}/review-preview` with `{assignment, admissionId, resultId, resultDigest}` is a read-only preview for the current assignee. It returns the exact saved result identity, named independent reviewer, Review column, task/workflow revisions and a `previewDigest` binding what was shown. A project must have exact review configured, the named reviewer must have task write access, and the task cannot be blocked, already in/past Review or have a coverage binding. The preview does not send the plan, grant access, or move the task.
* `PATCH /tasks/{id}` `{title?, notes?, column?, index?, above?, assignee?, assigneeLabel?, due?, milestoneId?, labels?, fields?, force?, via?, reviewedRevision?}` → `{task}`. `via` names the agent or app writing for the caller (as on create): a title or notes it writes are not the caller's own words (see `GET /tasks/{id}/work` `trust`). An absent key is left alone (inside `fields` too: only the fields named change, `null` clears one); `assignee`, `due` and `milestoneId` set to `null` clear them; `column`, `index` and `above` move the task (default: end of the column), as on `/move`.
* `POST /tasks/{id}/move` `{column, index?, above?, force?, workflowRevision?, reviewedRevision?}` → `{task}`. `index` is the position inside the target column (clamped), counted without the task itself. `above`, with it, is the id of the task it was put right under: a teammate may have added, moved or deleted a task since the caller last read the board, so while that task is in the target column the moved one goes right under it, and only otherwise to `index`. An older Portal ignores `above` and uses `index`. The columns it touches are renumbered 0..n. Moving a blocked task out of the first column returns `409 conflict` with `detail.reason: "blocked_by_dependencies"` and blocker ids/titles. `force: true` (here and on `PATCH /tasks/{id}`) bypasses this gate only for a person who manages the board (`can.force`: org owner/admin, workspace admin, or the project's manager on a project board). Anyone else, and an agent or app writing for someone (`via`), even for a manager, gets the same `409` with the blockers. A blocker that becomes done clears `blocked`, and nothing moves or starts on its own.
* `POST /tasks/{id}/dependencies` `{dependsOnTaskId}` adds a blocker; `DELETE /tasks/{id}/dependencies/{depId}` removes it. Both tasks must be on the same board: the same project, or both workspace-level tasks of the same workspace (else `400 invalid_input`, `detail.reason: "dependency_cross_board"`). The caller needs write access to the task and read access to its blocker. Self-dependencies and cycles return `400 invalid_input` (`detail.reason: "dependency_cycle"` for a cycle); at most 25 dependencies are allowed per task. Deleting either task cascades its dependency rows.
* `DELETE /tasks/{id}` → `{ok: true}`.
* For a reviewed task change, open the task as the reviewer, show the proposed edits against that response, and pass its `reviewedRevision` with the approved PATCH. If the field is absent on an older Portal, do not send the guarded update. A stale revision returns `409` with `detail.reason: "reviewed_task_changed"`; nothing is applied. Fetch and show a fresh preview rather than retrying automatically. The token is opaque, scoped to the reviewer and destination, and never replaces the permission check. Ordinary PATCH requests without a review token retain their existing behavior.
* `GET /tasks/{id}/edit-proposals` returns `{proposals}`, with metadata only for up to 50 recent, available proposals against this task's current version. Requires task read access.
* `POST /tasks/{id}/edit-proposals` with `{reviewedRevision, title?, notes?}` stores one immutable project-scoped proposal for the current task, returning `{proposal}` with its snapshot ID and author. At least one edited field is required. This needs task write and snapshot permissions. It does not change the task, create a public link or trigger an Agent. Proposal snapshots use normal retention and revocation and are not transferable to another project.
* `POST /tasks/{id}/edit-proposals/preview` with `{leftId, rightId}` compares two available proposals from different people against their original shared task version. Returns `{taskId, left, right, safePatch, conflicts, mergeRevision}`, with each conflict carrying `{field, current, left, right}`. Disjoint and identical edits appear in `safePatch`; conflicting values do not. A stale task base returns `409 proposal_base_changed`. This preview is read-only and does not grant permission to apply.
* After explicitly reviewing both proposals, `POST /tasks/{id}/edit-proposals/apply` with `{leftId, rightId, mergeRevision, choices?}`. Keep the same proposal order and use the revision returned to the same reviewer. `choices` must name each conflicting field as `left`, `right` or `keep_current` (and no other fields). Applies only the compatible edits plus the selected conflict values, never arbitrary replacement text. Returns `{applied:true, task}`; if all proposed changes were conflicting and the reviewer kept all current values, returns `{applied:false}` without a write. Revocation, expiry, access loss or task changes invalidate apply. Open the latest task and review again, never retry an old apply automatically.
* `POST /tasks/{id}/comments/read` `{upTo}`, for whoever can read the task: the caller read its comments up to the one with that id. Their own unread notifications of mentions in those are marked read, except a hand-over, a request to look at the work or for the task back, and one with a question mark: those wait for an answer. Nobody else is told, and an id that is no comment of this task reads nothing.
* `GET /tasks/{id}/comments` → `{comments}`; `POST /tasks/{id}/comments` `{body, via?, from?, parentId?, clientId?}` (1–4000 characters) → `{comment}`. `clientId` is the caller's own key for it (1 to 128 bytes), as on a new task. `POST /tasks/{id}/comments/{comment}/reactions {emoji, on?}` puts the caller's mark there or takes it off as `on` says, so the same request twice changes nothing; without `on` it is turned round. `from` writes it as one of the caller's own bots (`bot:<caller>/<botId>`; anyone else's, or a remote address, is refused); a comment then carries `from` and `fromName` (the bot's registered name, else its id), and its `author` stays the owner, who answers for it.
* `GET /orgs/{o}/tasks?assignee=&column=&label=&q=&milestone=` → `{tasks}`: tasks across every board in the org that the caller can read (the "My tasks" view); each task also has `scope:{workspace:{id,name}, project:{id,name}|null}`, `columnName`, `done` (it sits in its board's effective Done column) and `begun` (it is not done, and has left the board's first column, where tasks wait). Use `milestone=none` for tasks without a milestone.
* `GET /orgs/{o}/tasks/given` → `{tasks, more, looks}`: what the caller gave to another person and is not done, on boards they can read, newest first and at most 100; `more` says that older ones are left out. Each is `{id, title, workspaceId, projectId, due, assignee, holder:{id, name}, given:{at, said}}`: `given.at` is when that person got it, and `said` the task's comments since then. A task the caller gave to a bot is not in it. `looks` are the open tasks they asked a member to look at with a comment that starts "Ready for review." and mentions them, each in the same shape, whoever has the task: `holder` is who was asked and `given.at` when they last were. One leaves when that person comments "Looks good." or "Sent back.", or the task is done; newest first, at most 100.

A task is `{id, boardId, orgId, workspaceId, projectId, title (1–200), notes (≤ 10 000), column, order, assignee, assigneeLabel, due, milestoneId, labels, fields, risk, approvalStatus, approvedBy, approvedAt, blockedBy:[{id,title,done}], blocked, createdBy:{id,name}, via, createdAt, updatedAt, commentCount, work, assignedBy, parentId}`; `work` is a bot task's work or `null`, `assignedBy` who gave it its assignee, `parentId` the task a lead bot split it from (§ Bots that take work). Risk is `low|medium|high`; a new high-risk task starts pending, and one that becomes high-risk has `none` until somebody requests approval, with what to check. Title, notes or risk edits clear an existing approval. `POST /tasks/{id}/request-approval {note?}` sets `pending`; `POST /tasks/{id}/approve {decision?, note?, expectedUpdatedAt?}` defaults to approved and also accepts `decision:"approve"`; `POST /tasks/{id}/reject {note?, expectedUpdatedAt?}` sets rejected. Decisions are limited to org owner/admin, an org approver with a seat in the task's workspace or project, workspace admin or project manager; guests and regular members/developers are denied (`403`), and somebody outside the organisation gets the `404` of a task that does not exist. `expectedUpdatedAt` is the task's `updatedAt` the reviewer last saw: if the task changed since, the decision is `409 conflict` ("This request changed after you opened it…") and nothing is decided. Without it a decision is not guarded, as before. `blocked` is true when a dependency is not in its board's effective Done column; `blockedBy` lists blockers visible to the caller. `assignee` is an address on this portal (`user:<id>` or `bot:<ownerId>/<botId>`, docs/design/company-and-federation.md § Foundation) or `null`; `assigneeLabel` is what to call the assignee (a person's name, a bot's name or else its id, or a free-text agent's name when `assignee` is `null`). In requests `assignee` is an address or `null`; `assigneeLabel` is ignored (a bot goes by its registered name). An unregistered bot is `400` with `detail.code: "bot_not_registered"`. For one more release the objects from before addresses are read too: `{kind:"user", id}` as `user:<id>`, and `{kind:"agent", name}` as a free-text agent (no address, the name as its label). An address on another portal is `400` with `detail.code: "federation_disabled"` (tasks do not federate; § Federation covers mail and direct messages). `due` is a real calendar date `YYYY-MM-DD`; `labels` are up to 8 distinct (case-insensitive) strings of 1–24 characters. `via` is the name of an agent that acted for the person (an agent that creates a task or comment through the person's connection says so); it is shown on the task and recorded in the audit detail, and the actor stays the person.

Assignment: creating a task with an `assignee`, or changing it to another address, writes a `task.assign` audit row (`detail: {title, assignee, assigneeLabel, owner, workspaceId, projectId}`, where `owner` is the user who answers for the address) that the org feed announces as `task.assigned` to whoever can see the task's scope (the assignee always can: they, or the bot's owner, can write on the board, or at least read it when a manager assigned a report). It also leaves a `task_assigned` notification for `owner`, unless `owner` assigned it. Unassigning, a new `assigneeLabel` for the same bot, and a free-text agent announce nothing.

`GET /orgs/{o}/notifications` → `{notifications}`: the caller's latest 100 that they can still read, newest first, each `{id, kind, body, title, sender, workspaceId, projectId, createdAt, readAt}`, `due` when it is about a task with a date, and by `kind`: `task` (a mention in a task comment: `taskId, commentId`), `message` (a mention in a message: `conversationId, messageId`; with `why`, told without being named: `reply`, it answers a message of the caller's, or `direct`, the latest message of a direct conversation, one row for each), `task_assigned` (`taskId, assignee`: the address the task went to, the caller's own or one of their bots; `body` is the task's title; `via`, when an agent or a rule of the team assigned it for `sender`) or `task_work` (`taskId, assignee, state`: the bot the caller gave the task to is `done`, `failed` or `waiting_owner`). An assignment and a work change are kept once per task and recipient: a newer one refreshes the row (unread again). When the task is moved to its done column or goes to somebody else, the assignment and the comment that handed it over (or gave it back) are marked read and say `settled: true`; a comment of the caller's own that starts "I have this." marks them read. `POST /orgs/{o}/notifications/{id}/read` marks one read. `POST /orgs/{o}/conversations/{id}/read` also marks the conversation's rows read, up to the message it was read to. Only what a person writes tells someone without naming them; what a bot writes does not. Types: `OrgNotification` and `TaskAssignedData` in `sdk/types/tasks.ts`. With `?apps=1` the answer also has rows about shared apps (`AppNotification`): `app_shared` (someone shared an app with the caller; once per app), `app_review` (someone asks the caller to let one be shared) and `app_decided` (the caller's own request was answered), each with `listingId, packageId, version, status`; `title` is the app's name. Without it they are left out, so an older Mini never meets a kind it does not know. `?keeping=1` does the same for who looks after an app (`AppKeepingNotification`, with `packageId`, and `instead` for a retired one): `app_offer` (the caller is asked), `app_passed` and `app_declined` (the answer to the caller's own question), `app_given` (the caller has it from someone who left), `app_alone` (its owner left, and the caller can choose the next one) and `app_retired`. Each is there while it still holds. `?news=1` does the same for announcements (`AnnouncementNotification`, § Announcements), and `?away=1` for time away (`AwayNotification`: `{id, kind: "time_away", asks, from, until, sender}`): with `asks`, `sender` asks the caller to cover those days, and without it `sender` cannot cover the caller's own. Each stays until it is answered, or until somebody else is chosen (§ Time away).

Audit (`GET /orgs/{o}/audit`): `task.create`, `task.update` (`detail.fields` lists what changed; a custom field shows as `field:<id>`), `task.assign`, `task.move` (`detail.from`/`to` are column names; also written for a reorder inside a column), `task.delete`, `task.comment` (target kind `task`) and `board.columns` (target kind `board`; written by the legacy `PUT …/board`). Configuration changes write `appconfig.update` and the template actions `board.template.create|delete|apply` (§ App configuration, § Board templates). A request that changes nothing writes no row.

Not implemented: attachments, task history beyond the audit, notifications other than mentions and assignments, and moving a task between boards.

### Phone review page (Prompt 36)

The Portal serves a small web page for reading a request and answering it from a phone, with no Mini host, pairing or terminal (`src/review_page.rs`, `src/review_ui/`). It is at the Portal root, outside the base path: `/review` (and `/review/`), `/review/app.js` and `/review/app.css`. Every file is sent with `Cache-Control: no-store`, `X-Frame-Options: DENY`, no referrer and a strict CSP (`default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'`, no inline code, no framing).

* The page holds no data of its own. The person signs in with `/auth/login` (the session token is kept in the tab's `sessionStorage`) and the page then uses only the ordinary task, comment and approval routes above, with that person's own permissions.
* Approve (`/approve`) and Request changes (`/reject`) send `expectedUpdatedAt`, so a phone that was offline never decides a request that changed. A person who is not an approver gets `403`, and the page offers to send the same words as a comment.
* A typed draft is kept only in the browser's `localStorage`, per account and task, for 7 days, and is cleared on sign-out. It is never put in the page title, an address or a notification.

## Project management

Project creation remains `{name, slug?}` compatible and also accepts optional `{description, status, targetDate, leadUserId, health}`. `status` is `planned`, `active`, `at_risk`, `paused`, `completed` or `archived` (default `active`); `health` is `on_track`, `at_risk`, `off_track` or `null`; `targetDate` is a real `YYYY-MM-DD` date; `leadUserId` must identify an active org member who can access the workspace. `PATCH /projects/{p}` accepts these fields alongside `name` and `slug`; `targetDate: null`, `leadUserId: null` and `health: null` clear them. Only the project manager, workspace admin, or org owner/admin may update project metadata.

* `GET /workspaces/{ws}/milestones` · `GET /projects/{p}/milestones` → `{milestones:[{id, workspaceId, projectId, title, description, dueDate, status, createdBy, createdAt, updatedAt, totalTasks, doneTasks}]}`. `doneTasks` counts tasks in the effective Done column of their board.
* `POST /workspaces/{ws}/milestones` · `POST /projects/{p}/milestones` `{title, description?, dueDate?}` creates an open milestone. Workspace admins/org admins manage workspace milestones; project managers, workspace admins and org admins manage project milestones. `PATCH /milestones/{id}` accepts `title`, `description`, `dueDate` (nullable) and `status` (`open|closed`). `DELETE /milestones/{id}` clears task references to `null` in the same transaction before deleting the milestone.
* `GET /projects/{p}/updates?limit=&before=&beforeId=` → `{updates}`, newest first (default 50, maximum 200). `before` (ms) answers only those from before that time, and with `beforeId`, the id of an update of that very time, also the ones of the same moment that come after it: pass the `createdAt` and `id` of the last one of a page to get the next. A Portal from before this (2026-12-26) ignores both and sends the newest again. `POST /projects/{p}/updates` `{health, title?, body, syncProjectHealth?}` → `{update}` with `health` in `on_track|at_risk|off_track`; it synchronizes `projects.health` by default (`syncProjectHealth:false` disables this). Credentials detected in either text field are rejected with `400` and `detail.code: "secret_detected"`. Non-guest project members may post. `DELETE /project-updates/{id}` is allowed to its author, project manager, workspace admin, or org owner/admin.
* **Recurring project check digests (Prompt 34, `service/check_digests.rs`, tests `tests/check_digests.rs`).** `POST /projects/{p}/check-digests {checkKey, period, title?, body, health}` publishes a recurring check's digest as an ordinary project update, **at most once per `(project, checkKey, period)`**: a second call for the same period (a duplicate wake, a retry after a lost answer, the owner's other device) writes nothing and returns the first `{update, publication, created:false}` (`update` is `null` if someone deleted it; the period still counts as published). `checkKey` is 1–120 and `period` 1–32 letters, digits, `.`, `_`, `:` or `-`; unknown fields are refused (`400`), and so are credentials (`detail.code: "secret_detected"`). The caller needs `WriteTasks` on the project at that moment (`403`/`404` otherwise), so an owner who lost access cannot publish. It never changes the project's health, and project summaries skip digests for `effectiveHealth` and `latestUpdate` (a digest is a report, not a person's check-in). `GET /projects/{p}/check-digests/audience` (for callers with `WriteTasks`) → `{readers:[{userId, name}]}`: everyone who can open the project and so read a digest there (active org owners and admins, workspace members and project members who pass `ViewProject`; Portal operators with no role in the org are not listed). It is audited as `project_check.publish` with `{workspaceId, projectId, checkKey, period}` only (no title or body), which has no live-event mapping: an org webhook that takes every audit row learns that a digest was published, never what it said. Check-ins uses `checkKey = "overdue-tests-stale-reviews:<ownerUserId>"` and the ISO week in the owner's zone as `period`.
* **Who saw an update.** `POST /project-updates/{id}/seen` (anyone who can view the project) records the caller's first view → `{recorded}`; the author's own view is not recorded (`{recorded:false, reason:"author"}`), nor a second one. `GET /project-updates/{id}/seen` → `{updateId, count, seen}`: `seen` is `[{userId, name, seenAt}]` for the update's author and project managers, `null` (count only) for other viewers. Check-ins records a view when its feed shows the update, and the Portal app's project Check-ins list does the same (CR P34-1). Tables `p34_check_publications`, `p34_update_views` (migration `p34_project_check_digest`).
* Project summaries return `{effectiveHealth, project:{health, effectiveHealth, …}, lead:{id,name,email}|null, memberCount, tasks:{total,open,done,overdue,blocked,byColumn:[{id,name,count}]}, milestones:{open,closed,nextDue}, latestUpdate:{id,health,title,body,author,createdAt}|null}`. `effectiveHealth` is the project override, otherwise latest check-in health, otherwise `null`. `overdue` counts open tasks whose day is over everywhere (12 hours behind UTC), and `nextDue` goes by the same day. The workspace endpoint returns only projects visible to the caller. Task and dependency rollups scan task/dependency rows in batches, rather than querying once per task.

Project and team mutations write audit rows: `project.update`, `milestone.create|update|delete`, `task.dependency.add|remove`, and `project_update.create|delete`. The event feed emits scoped `project.updated`, `milestone.*`, `task.dependency.*` and `project_update.*` events only to members allowed to view the relevant workspace or project.

### Moving a project to another workspace (Prompt 37)

A project manager exports one project as a bundle and a workspace admin elsewhere imports it with an explicit identity map (`service/project_transfer.rs`, tests `tests/project_transfer.rs`). Access never travels: the importer is the only member of the new project.

* `GET /projects/{p}/export` (`ManageProject`) → preview `{format, version, project: {id, name}, counts, artifacts: [{id, title, kind, eligible, selected, reason}], identities, excluded: [{what, count, reason}], unavailableLinks}`. Nothing is created and no link token appears. An artifact is not eligible when it is a conversation transcript, a task edit proposal, a document-review revision, or revoked or expired; `reason` says which (`null` when eligible).
* `POST /projects/{p}/export {artifactIds}` (`ManageProject`) → the bundle `{manifest, payload}`. Only the shared artifacts named in `artifactIds` travel; one that is not a live, eligible artifact of the project is `400` with `detail.code: "artifact_not_exportable"`. `manifest` is `{format: "mini.project-export", version: 2, exportId, createdAt, createdBy, source: {orgId, workspaceId, projectId, projectName}, payloadSha256, counts, identities: [{sourceUserId, name, usedAs}], excluded, unavailableLinks}`; `counts` has `tasks`, `milestones`, `dependencies`, `projectUpdates`, `artifacts` and `decisions`. `payloadSha256` is the lowercase hex SHA-256 of the payload as compact JSON with keys sorted at every level. People appear by display name only. A link to a carried artifact becomes a marker that the import turns into the new link; any other snapshot link becomes "[unavailable: …]" and is counted in `unavailableLinks`. Audit `project.export`.
* `POST /workspaces/{ws}/project-imports {bundle, identityMap: {sourceUserId: destUserId | null}, name?}` (`CreateProject` on `ws`) → receipt `{exportId, payloadSha256, source, project, moved, decisionVersions, expected, artifacts: [{sourceId, id, title, link}], identities, lead: {sourceUserId, mappedTo, applied, rule} | null, notApplied, assigneesDropped, unavailableLinks, excluded, grantsCarried: false, alreadyImported, access}`. `identityMap` names every person in `manifest.identities` and nobody else, each mapped to a member of the destination organization or `null`. `name` replaces the project's name when the source name is taken. A mapped lead or assignee is applied only when they can already see the destination workspace (lead) or project (assignee); otherwise they are listed in `notApplied`. A check-in says who imported it, and whom and what day the file names. Audit `project.import`.
* Import errors are `400` with `detail.code`: `identity_map` (a person missing, unknown or not in the organization), `unsupported_manifest` (not a project export, or another `version`: a Portal reads only its own version, so version 1 and version 2 Portals refuse each other's bundles), `invalid_manifest`, or `integrity` (the payload does not match `payloadSha256` or `counts`, or is inconsistent). A bundle over 16 MB is `413 too_large` (`detail.code: "project_transfer_too_large"`) on export and on import.
* A retry of the same bundle (same `exportId` and `payloadSha256`) into the same workspace, while the project it made still exists, returns the saved receipt with `alreadyImported: true` and creates nothing. The import runs in one transaction, so a failed one leaves nothing behind.
* **Decision records (Prompt 38).** Version 2 adds `payload.decisions: [{taskId, versions: [{version, baseVersion, status, ownerUserId, outcome, rationale, evidence: [{kind: task|snapshot, id | null}], reviewDate, createdByUserId, createdAt, decidedByUserId, decidedAt}], reviewed: [{kind, id, version, createdByUserId, createdAt}]}]`; `counts`, `moved` and the preview gain `decisions`, and the receipt gains `decisionVersions`. Decision owners, authors, deciders and reviewers appear in `identities[].usedAs` and must each be mapped to an active person who can open the destination workspace: `null`, or anyone else, is `400 identity_map` with `detail.decisionPeople`. Each record gets a comment by the importer that it came from a file, and the audit row's `decisionPeople` says who stands for whom. Versions keep their numbers, order and statuses (nothing is approved again). Evidence that did not travel has `id: null` and shows as unavailable at the destination; reviews of work that did not travel stay behind and are counted in `excluded`.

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

`levels` limits where a key may be set (default: all three). The Team board declares its own (`template`, `onboarded`, `columns`, `fields`, `cardFields`); the same list is built into the portal, so it works for any installed version. So does the **Dashboard** (`dev.mini.dashboard`): `layout` (`json`, `{"items": [{"widget": "builtin:needs-you", "size": "l"}, {"widget": "app:<appId>:<widgetId>"}, {"widget": "action:<appId>:<actionId>"}]}` (`action:` pins an action that each member runs as themselves), default no items; a malformed item is refused on write with its position; a custom widget in it reads with read-only actions of the apps that come with Mini, so one with another action is refused by its title, and is left out of a stored layout when it is served) and `layoutMode` (`suggested` = members may change it, `fixed` = they may not). The Dashboard reads the effective values through the host (`GET /api/v1/apps/dashboard/org-config`).

Values are stored per app and level in `app_config`, one row per org, workspace or project. **Effective value = default ← org ← workspace ← project, per key**, and every key reports its level in `sources`. A value is validated against its declaration on every write (type, `min`/`max`, `maxLength`, enum options; a `json` value is at most 64 KB).

* `GET /orgs/{o}/apps` → `{apps:[{appId, name, version, icon, schema, configured:{org, workspaces, projects}}]}`: apps visible to the org that declare settings (the Team board always does). Any member.
* `GET /orgs/{o}/apps/{appId}/config?workspace=&project=` (also `GET /workspaces/{ws}/apps/{appId}/config`, `GET /projects/{p}/apps/{appId}/config`) → `{appId, name, version, orgId, workspaceId, projectId, level, schema, values, sources, layers:{org, workspace, project}, can:{org, workspace, project}}`. `values`/`sources` are the effective ones at that scope; `layers` is what each level stores; `can` is what the caller may write. Anyone who can see the org, workspace or project.
* `PUT` the same paths (without the query) `{values:{key: value | null}}` → the config object. `null` removes the key at that level, so it is inherited again ("reset to inherited"). Keys the app did not declare, or not allowed at the level, are `400`. **Who may write:** org owner/admin for the org level; workspace admin (or org admin) for a workspace; project manager (or workspace/org admin) for a project. Others get `403`. A write that changes nothing writes no audit row.
* Audit `appconfig.update` (target kind `app`): `detail {app, level, scopeId, keys, cleared, workspaceId, projectId}`.
* Deleting a workspace or project deletes its configuration rows.
* The Team board refuses a `columns` change that would leave tasks in a column the board no longer has (`409`, `detail.reason: "columns_in_use"`); every board that would inherit the value is checked.

### Deleted tasks

A deleted task is kept for 30 days with everything the board's people wrote on it, so that a teammate can bring it back. A board keeps its newest 200; past that the oldest goes. A board whose `can.restore` is `true` has this, and the caller may use it. An older Portal sends no `can.restore`, and there a deletion is final.

* `GET …/board/deleted` answers `{tasks: [{id, title, comments, deletedAt, deletedBy, column, canForget}], days}`, newest first. It takes the right to edit the board: a guest or viewer gets `403`, and somebody who cannot see the board `404`.
* `POST /tasks/{id}/restore` puts the task back under its old id and in its old place, with its fields, comments, replies, reactions, steps, and links to other tasks. Anyone who can edit the board may do it. What is gone since is left out rather than guessed: a link to a task that no longer exists or that would now close a circle, a parent, a milestone. A task whose column was removed goes to the first column. A bot's unfinished work comes back as stopped, so nothing starts again by itself. A full board answers `409`, and a task that somebody else brought back first `404`.
* `DELETE /tasks/{id}/deleted` ends it for good, for the task's creator or a workspace admin, who are also the people that may delete a task.

A restore is the audit action `task.restore` and reaches the live feed and webhooks as `task.created`; deleting for good is `task.forget`, in the audit log only. Notifications, reports held for an approval, and an agent's run and review records are not kept. Deleting a workspace or project deletes what was kept for its board too.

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

`GET /orgs/{o}/policies` lists every area with its published row and, for people who can edit policies, its draft (the Portal app's editor). Hosts need only what is **published**, in one object:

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

With `Accept: text/event-stream` the same feed is a stream: one `event: org` frame per entry, `id:` = its `seq`, `data:` = the JSON entry above. `since` may also come from the `Last-Event-ID` header on a reconnect. The stream opens with an `event: ready` frame (`data: {orgId, head, epoch, resync}`). When the portal cannot replay from there it sends one `event: resync` frame (`data: {"head": <head>, "reason": "cursor"|"lagged", "epoch": <epoch>}`) and then continues from the head. `epoch` identifies the portal's current feed. It changes whenever the portal starts (`seq` restarts with it), so a cold restore always changes it. A comment frame (`: keep-alive`) is sent about every 15 seconds. The stream ends when the token is revoked or the member loses the org.

### Who sees which event (RBAC, per event)

The portal filters **each event** for the asking member, at read time, with the same rules as the matching read endpoint:

| Events about | Visible to |
| --- | --- |
| `task.*`, `board.*` | members who can read that board: the workspace's or the project's members (and org owners/admins) |
| `snapshot.*` | members the snapshot is shared with (§ Shared snapshots) and its author; org owners/admins see the metadata of all |
| `member.*`, `invite.*` | org owners/admins; the person it is about (`targetId`) sees their own `member.role` / `member.remove` |
| `workspace.*`, `project.*` | members of that workspace/project, org owners/admins |
| `announcement.changed` | everyone in the org, guests too: it has no id, title or name, only says that announcements are to be read again |
| `announcement.confirmed` | the author of the announcement only |
| `package.keeping` | whoever the app is shared with, when it changed hands, was retired or brought back; that somebody was asked, only them, whoever asked and the owner. `data` has only `packageId` |
| `package.*`, `listing.*`, `template.*`, `appconfig.*` | every member for what is visible in their catalog; approvers for pending ones (`listing.requested`). A listing for chosen people: those people, the requester and the decider only |
| `skill.*`, `policy.*` | every member (the same as `GET /orgs/{o}/skills` and `…/policy`) |
| `access_review.changed` | org owners/admins, and the admins of the workspace it is about. It has no id, title or name, only says that access reviews are to be read again |
| `handoff.changed` | the two people an offered run is between, when it is offered, answered, taken back or runs out |
| `conversation.members` | everyone in the conversation, and whoever was just taken out of it |
| `device.pending`, `device.decided` | org owners/admins |
| `agent_request.created`, `agent_request.decided` | whoever may decide the request, and who asked |
| `auth.*` | never in this feed (admin audit only) |

A member removed from the org gets `403` on the next request. A host that loses access to a workspace sees a `workspace.members` or `member.role` event and re-reads `GET /me`.

### What the host does with it

The host (`mini-host`) opens an authenticated SSE stream for each connected org and resumes it with `Last-Event-ID: <cursor>`. It parses `ready`, domain event frames (such as `task.created`) and `resync` frames as they arrive, stores each handled cursor and reconnects with bounded exponential backoff and jitter. If SSE is rejected (for example, `406` or a response without `text/event-stream`), it falls back to the JSON feed every 5 seconds and retries SSE periodically. On the first connection it establishes a head cursor without replaying old history.

For each new event, the host:

1. Emits `portal.event` `{account, orgId, seq, ts, action, actorId, workspaceId?, projectId?, targetType?, targetId?, detail, mine}` (`mine`: the actor is the signed-in person).
2. Emits `portal.invalidate` `{account, orgId, scopes, workspaceIds, projectIds, seq}` for each new event. `scopes` is a subset of `tasks`, `snapshots`, `members`, `catalog`, `tree`, `policy`; screens re-fetch what they show for those scopes. `catalog` also emits `catalog.changed`; `tree` (membership, workspaces, projects, org) re-reads `GET /me` first and emits `contexts.changed`.
3. Stores each handled cursor; a `resync` may move it to the current head.
4. On `resync` or an epoch change, the host re-reads `/me` and org data before moving the cursor; it then emits `portal.resync` `{account, orgId, seq, restored}` and invalidates every scope. `restored: true` means the portal's epoch differs from the one this host saved, so the portal may have lost writes it had already acknowledged (§ Restore and resend). If that refresh fails, it reconnects with the old cursor and retries.
5. On `429` it emits `portal.rate_limited` `{account, orgId, retryAfterMs}` and waits. An unreachable portal marks the account `offline` (the cached tree keeps working) and is retried with bounded backoff and jitter, at most about 10 seconds apart while nothing answers at all. A portal that answers `404` or rejects SSE uses JSON polling and is asked about SSE again after ten minutes. When any other call reaches the portal while the host waits, it tries the stream again within about a second. A stream that says nothing for 45 seconds (three keepalives) is dead and is opened again, on a connection of its own. When the time of day ran ahead of the steady clock, the computer slept: the stream is opened again within about five seconds, later calls use new connections, and calls from before the sleep get two more seconds. A read is then asked once more; a change ends with `upstream_error`, as after a timeout, and its sender finds out whether it arrived.
6. When an open stream ends it emits `portal.feed` `{account, orgId, open: false}`, and `{…, open: true}` once it is open again. A first connection emits neither. `open: false` is not "offline": only the feed may be gone, so a team room asks the portal once, and says it is offline when nothing answers within 5 s (a connection that hangs open). A save that gets no answer within 8 s shows the same; the room keeps waiting for that answer. After 2 s without one, or at once when the app is told to save because it is about to go, it also keeps a copy on this computer, which the next open sends if the app was closed meanwhile. On `open: true` a room that is offline sends what waits and catches up at once, and `mini.messages` sends what waits.

`portal.event`, `portal.invalidate`, `portal.resync` and `portal.rate_limited` go to the shell over the host's event stream, and to the installed first-party apps that follow the org (Team Board `dev.mini.teamboard`, Portal `dev.mini.portal`, Dashboard `dev.mini.dashboard`, Check-ins `dev.mini.checkin`) as a copy tagged with that app's id, because an app token only receives events tagged with its own id. The shell, which sees every event, should use the copy that has no `app_id`. They are **not** on the third-party event allowlist (`mini_contract::events_allowlist`), because they say who did what in a team. `portal.resync` carries no team data, so every enabled app gets a tagged copy: any app may hold a shared collab room. The same goes for `portal.feed`.

### Shared room deletion and recreation

Room revisions restart at 1 after deletion. A revision alone cannot identify a document. Full and incremental reads of an existing room return an opaque `roomGeneration` alongside `head`. Successful writes and live room updates carry the same value. Compare it only within one account, scope, app and room. Existing rooms keep the marker `legacy` until deletion.

A read with `?since=<seq>` answers `{since, ops}`, or the whole document where a list of changes would leave something out: `since` is past the room's `head`, or older than a deletion the room has forgotten. Deletions are kept for 30 days.

A read may also carry `features`, a list of what the portal does for that room beyond storing it. The SDK shows it as `room.features`. `unsigned`: in a Creative session, a card saved without a name has no author in any answer or event, only its writer can sign it, and votes given while they are hidden are answered only to the person who gave them until they are shown. An older portal sends no list.

In the core rooms of a team (what is shared, items, activity, goals, words, starters, rules, status and about), a name in an entry is the writer's own or one the entry already had. The portal stores the writer's in place of any other, and the receipt carries the stored value. An entry about one person is set by that person (`not_yours`); anyone who can write may still remove it.

On deletion the Portal publishes one replayable `collab.ops` event with `{"deleted":true,"head":0}` to the room's audience after commit. Discard the old cursor and reload the full document. Do the same if a later incremental read reports a different generation, even when the revision matches.

When the SDK receives the deletion, it discards acknowledged writes saved for restore and cancels pending recovery of those writes. User drafts remain separate. If a client misses the deletion entirely and the room still has no replacement, an empty backup alone cannot tell the client whether the room was intentionally deleted.

When available, keep the generation with each edit, including offline edits. Send it as `roomGeneration` on each `set`, `del` or `arr` operation. A missing or replaced room rejects a guarded operation with `room_replaced` without creating a room or advancing the revision. Other operations in the batch can still succeed. The SDK retains rejected drafts for review. Older clients that omit the field retain their previous behavior and cannot detect these stale writes.

### Restore and resend

The SDK excludes acknowledged writes from a different known room generation during recovery. Backups predating the room and older servers may lack generation information.

After a cold restore, the portal no longer has anything written after the backup, even writes it had acknowledged. The hosts that made those writes recover what they can:

* **Receipts and identity.** Room GET and POST …/ops responses include a top-level opaque `roomGeneration`. Both compact and inline events carry it too. A change requires a full document reload even when the replacement has reached the previous sequence number. Each applied receipt includes `{i, seq, at}`. The portal also timestamps each row in `entries` and `arrangement`. Only the portal clock is used to compare receipts and rows.
* **Deletion.** An authorized room DELETE changes its generation in the same transaction, even if the backup had no rows. A new room at the same address uses the new generation. A backup taken before a room's first write can still accept that write. The portal keeps one marker per deleted address in `portal_settings`, containing a hash of the room address and an opaque ID.
* **Live and offline writes.** The SDK pins each op to the generation of the document being edited, persists that generation on queued drafts and includes `roomGeneration` in each op. A first offline open or a legacy queue row without a generation can target only the original generation (`initial`). Stale drafts stay private, and the SDK waits for durable local storage before removing them from the queue.
* **Retention.** The SDK keeps the latest acknowledged op per key, its generation and its receipt time in the host's workspace KV. Each team room retains at most 200 writes for up to seven days. Personal rooms keep no replay receipts.
* **When recovery runs.** The SDK checks a full document on a live `portal.resync` with `restored: true`, when an open finds a different remembered `restoreEpoch`, or when a previous attempt was interrupted. A write is a candidate only if the restored row is missing or older. A plain restart with unchanged rows sends nothing.
* **Replay.** With matching generations the SDK sends `{"op":"restore","restoreOp":"set","roomGeneration":"…","id":"card","value":{},"ifSeq":0}`. The same wrapper accepts `del` and `arr`. Every replay requires `ifSeq` to match the exact row revision observed on GET, including a tombstone's revision. Zero means the row was absent. An intervening edit, deletion or rearrangement returns `conflict` and leaves the recovered change on the device for review. Ordinary writes retain their existing semantics. The portal rechecks the generation inside the write transaction, so a concurrent room deletion returns `room_changed` and applies no stale replay.
* **A person's own entry.** In the core room `rules`, `off-<userId>` is that person's switch for the team's rules. An op on it from anybody else is rejected with `not_yours`, and the rest of the request goes through. In the core room `asked`, `poll:`, `pick:`, `made:`, `look:`, `note:`, `too:` and `next:` entries name their person after the second colon, and the same holds for them. Somebody else may only delete one that nobody reads any more: 30 days after the poll ended, or the look back once eight newer ones are over too, or 30 days after it was written where the poll or look back was taken out. Whoever asked need not wait once the list is full, and may delete an answer that never counted: an empty one, or one from after the end. In the core room `told`, `due-<userId>` is what that person was told is due in made apps, with when they want to hear ([made-app-due-dates](design/made-app-due-dates.md)). In the core room `picks`, `pick:<message>:<userId>` is that person's and `ask:<message>` is of whoever wrote the message. Somebody else may delete one whose message is gone or that counts for nothing, one 30 days after both it and the message were written, and in a room of more than 400 entries all of a question that was closed 7 days ago. Whoever asked may delete an empty answer and one from after the end. The `until` of an `ask:` entry is ahead when it is set: one in the past is `invalid`, unless it is the one that stands.
* **A person's own entry in an app's room.** The table in `crates/mini-portal/src/service/collab_own.rs` says which ids of which rooms are one person's: a vote, a check-in, days away, a read mark. Such an id names its person by their user id, or the entry is of whoever wrote it. A `set` from anybody else is rejected with `not_yours`, except where a Creative card comes back with the votes that went with it. So is a `del`, except from whoever manages the place, and where the app tidies up: an old entry, one whose dinner, chore or card is gone, one that is not from the person it names. The rest of the request goes through. An id that names nobody, or is in no such room, is everybody's. An app that adds an entry of this kind adds its line to the table.
* **Who can do what in a made app.** The workspace rooms of an app Builder made (`local.*`: `<key>.sharing`, `<key>.t-<table>`, `<key>.comments`, `<key>.links`) follow the levels kept in its `<key>.sharing` room: `none`, `view`, `add`, `edit`, `manage` ([builder-team-data.md](design/builder-team-data.md), "Who can do what"). `GET` answers `made: {can}` with the caller's own level, or `403 collab_forbidden` at `none`. An op past the caller's level is rejected with `not_yours`, a level that is not one with `invalid`, and the rest of the request goes through. While levels are set, live events of these rooms carry no `ops`: clients read the room again. Older portals send no `made` and keep no levels.
* **Rooms of one person.** `/orgs/{o}/collab/person/{workspaceId}/{app}/{room}` with the reads, writes and deletion of any other room, for what somebody keeps for themselves on all their computers ([builder-own-devices.md](design/builder-own-devices.md)). Room names start with `own.`. The path names no person: it is always the caller's own room, also for an owner of the organisation, and anybody who can read the workspace may have them. `collab.ops` goes to that person only and never carries content (`inline` is left out). At most 500 rooms per person and workspace. They go when the person or the workspace does. No presence, no history, no audit entry. An older portal answers `400`.
* **What a made app's record was before.** `GET …/{room}/past?id=&gone=1&before=` on a workspace room `<key>.t-<table>` of a made app answers `{changes: [{id, seq, kind, by, began, at, before?, after?}], names, days, before?}`, the newest first, at most 60 at once; ask again with `before` for older ones. `kind` is `add`, `edit`, `gone` or `back`. `id` is one record; `gone=1` is what was removed and is still gone, and empty for someone who may not add records. `DELETE …/{room}/past?id=` deletes what one record was before; it needs the `manage` level. A `set` with `back: true` is told as put back. `made.past: true` in a room's answer says that this portal keeps it, for 90 days.
* **Local recovery.** If generations differ, the SDK keeps the missing edits as unsent drafts with code `room_changed`. If either side lacks a generation, it uses `room_unverified`. The app can inspect `room.unsent()` and let the person copy, send or discard each draft. A failed draft save leaves recovery pending for the next open. Older portals reject the distinct `restore` op if a server change occurs between GET and POST.

Deploy the updated portal and SDK together. Legacy clients omit the ordinary write condition, and older portals ignore that condition. A database backup predating a deletion also predates its marker. Recovery cannot infer that deletion from the backup alone. REST writes such as tasks, comments and invites, room messages, writes outside the retention window, and writes on lost devices have no automatic recovery through this protocol.

## Release decision records

Two teams (workspaces) of one organisation bring accepted deliverables, check results, explicit risks and evidence links into one read-only record. Recording a decision ships and deploys nothing.

* `POST /orgs/{o}/release-records` `{title, workspaceIds: [a, b]}` opens a record; `POST …/{id}/items` `{baseVersion, items}` replaces the caller's team's items as a new version (stale `baseVersion` → `409 stale_version`; a team cannot touch the other team's items).
* Only an accepted deliverable can enter a record; evidence links must point at a live snapshot of the organisation.
* `GET …/{id}[?version=]` returns `{readOnly, record, selected, needsSync, versions, actions, viewer}`. Each item carries `currentStatus` and `changedSinceVersion`, so a revoked or expired evidence link stays visible. `POST …/{id}/sync` records such changes as a new version.
* `POST …/{id}/signoff` `{version, contentHash, note}` and `POST …/{id}/decision` `{version, contentHash, choice: proceed|hold, reason}` are for a team's lead only and must quote the version and hash they saw (`409 version_mismatch` otherwise). A decision needs a sign-off first. A new version needs fresh sign-off; earlier versions and their actions are never rewritten.
* When both leads have decided on the same version the record freezes (`outcome`: `proceed`, `hold` or `split`) and later writes fail with `409 record_frozen`.
* People outside both teams who are not org admins get `404`; a plain member of a team can read but not act. Leads of unrelated teams cannot read the record.

### Shared snapshot payload storage allowance

A published Data policy may set `snapshotPayloadLimitBytes` to a whole number from 0 to 1,099,511,627,776. Zero or an absent field disables the allowance. The unit is UTF-8 bytes in each stored snapshot's `content` column (including encoded PDF content), not total disk usage. Expired and revoked snapshots count until their payload is actually removed; lowering the limit never deletes existing records or blocks reads.

An owner or admin with policy-edit permission can call `GET /orgs/{org}/snapshot-storage`, returning `{usedBytes, limitBytes, remainingBytes}`; the two limit values are null when disabled. To set it, save the Data policy draft with `PUT /orgs/{org}/policies/data`, then `POST /orgs/{org}/policies/data/publish`. A rejected save returns 409 with `detail.code` `snapshot_storage_limit` and advises the creator to contact an administrator. Normal shares, document revisions and approved reports all use the same transaction-bound admission check. A refusal records neither a snapshot nor a successful publish audit.

## Shared Agent playbook discovery

`GET /projects/{p}/playbooks?q=&limit=&cursor=` lists active revisions in that project. Omit `q` for all titles. A nonempty title query is trimmed, limited to 120 characters and matched literally (ASCII case-insensitive). Filtering happens before the page limit (default 100, allowed 1–100). An applied nonempty query is echoed as `query` so clients can distinguish matches from an older Portal's unfiltered list.

A response includes `playbooks`, `hasMore` and `nextCursor` (null at the end). Pass the cursor unchanged with the same project and query. The continuation uses publication order with stable publisher, playbook and revision tie-breakers; retiring the last entry of the previous page does not invalidate it. This is a live list, not a snapshot. Refresh to see newer publications.

The response contains revision metadata only, not the runnable method. A teammate opens an exact revision with `GET /projects/{p}/playbooks/{publisher}/{id}/{revision}`. Both requests are authorized against the current project; search does not include other projects, personal drafts or retired revisions.

## Shared snapshots

A snapshot is a read-only picture of something a member chose to share with the org (a board view, an agent run's result, a dashboard) so a teammate can open exactly what they saw, without access to the source.

* `POST /orgs/{org}/snapshots {kind, title, body, share?: {workspaceId?, projectId?, members?: [userId]}, expiresAt?}` → `{snapshot}` (`201`). (Kind `document` is a document-review revision, § Document reviews; project search does not list it.)
  * `kind`: `board` \| `run` \| `note` \| `dashboard`. `title`: 1–120 characters. `body`: JSON, at most **256 KB** serialised; anything bigger is `400 invalid_input`.
  * `share` narrows who can open it. Omitted: every member of the org. Otherwise the union of the listed workspace's/project's members and the listed users, plus the author.
  * **Secrets are refused, not stripped silently.** The portal scans `title` and every string in `body` for credentials (private keys, `Bearer` tokens, API keys with a known prefix, `password=` pairs, vault item values). A hit is `400 invalid_input` with `detail: {reason: "secret_detected", paths: ["body.env.API_KEY"]}`; nothing is stored. Hosts redact before sending (`mini_contract::redaction`), so this is the second line of defence; a host that gets the `400` shows which fields to remove.
* `GET /orgs/{org}/snapshots?kind=&workspace=&project=&mine=1&limit=&before=` → `{snapshots}`: metadata only (`id, kind, title, authorId, authorName, workspaceId?, projectId?, size, createdAt, expiresAt?`), newest first, only those the caller may open. Without `limit` all of them; with one (1–100) that many, and those shared at the same moment as the last of them too, so that `before` (its `createdAt`) goes on after all of these.
* `GET /snapshots/{id}` → `{snapshot}` with `body`. `404` when it does not exist **or** the caller may not open it (the portal never says which). An expired snapshot is `404`. Deleting a project or workspace revokes every snapshot shared from it, links included.
* `DELETE /snapshots/{id}` → `{ok: true}`. The author, a workspace/project admin of where it is shared, or an org owner/admin. Everyone else who can see it gets `403`.
* Audit and feed: `snapshot.create` and `snapshot.delete` (target kind `snapshot`; `detail`: `{kind, title, size}`, never the body).
* `POST /orgs/{org}/snapshots/{id}/pin {pinned: bool}` → `{snapshot, changed}`. Pins a live **project** snapshot to that project's home (Prompt 21) or takes the pin off. Allowed for the person who shared it or a project manager (`ManageProject`); other people who can see it get `403`, everyone else `404`. A snapshot not shared to a project is `400`. At most **5** pins per project: a sixth is `409 conflict` until one is removed. Revoked or expired snapshots stop counting and cannot be pinned again. Snapshot metadata carries `pinnedAt` (`null` when not pinned; absent on portals older than Prompt 21, which a client reads as "this portal has no pins"). Audited as `snapshot.pin` / `snapshot.unpin`; the feed sends `snapshot.pinned {pinned, title, kind}` to the project only, and hosts refresh the `snapshots` scope.

### Organisation pages (kind `page`, D93)

A page is a snapshot that stays and can be brought up to date: something a member wrote (a note, a guide) for everyone in the organisation, or in one of its workspaces, to read. It uses everything above (who may share, the secret scan, the size limit, the storage allowance, audit, the feed) with these differences:

* `POST /orgs/{org}/snapshots {kind: "page", title, content, workspaceId?, redact?}` publishes it. `visibility: "link"`, a `projectId`, `expiresAt` and `expiresInSec` are `400`: a page is opened by signing in, belongs to the organisation or a team workspace, and stays until it is taken down. Its `expiresAt` is 9999-12-31, or the Data policy's `maxSnapshotRetentionDays` from the last change when one is set.
* `PUT /orgs/{org}/snapshots/{id} {title, content, revision, redact?}` → `{snapshot, changed, redactions}`: the next revision, by the person who published it or an org owner/admin. `revision` is the one the writer last saw; when someone changed the page since, `409` with `detail: {code: "page_changed", revision}` and nothing is written. The same words again are `changed: false`. No other kind can be changed: they answer `404` here.
* `DELETE /orgs/{org}/snapshots/{id}` takes it down for everyone.
* `content` is Markdown when it is text. The Portal app draws it (headings, lists, quotes, code, tables, links to the web or mail) and never as HTML.
* Metadata of every snapshot carries `revision` (1 unless it is a page that changed), `updatedAt` and `updatedBy` (null until then). A portal that predates pages leaves `revision` out, which a client reads as "this portal has no pages".
* A page can change, so it is not accepted as evidence in a decision or a release record.
* Audited as `snapshot.update`; the feed sends `snapshot.updated` to the workspace's people, or to the organisation.

### Versioned Browser research packets (Prompt 87)

`GET /me` includes `researchPacketRevisions: true` on supporting servers. An older server can still accept a standalone snapshot; clients must not fall back to it after an uncertain versioned send.

* `POST /projects/{project}/research-packets/{packet} {baseRevision, submissionId, title, entries}` → `{packetId, receipt, replayed}`. Generate a new random client packet ID and use base `0` to start; to revise, use the same packet ID and the last revision reviewed. Supply a fresh random submission ID for every new reviewed send. IDs accept 16–80 ASCII letters, digits, hyphens and underscores. The request accepts 1–25 Browser web entries with `url, title` and optional `note, excerpt, addedAt, kind, capturedAt, pageHash, by`. The server supplies the revision number.
* A receipt is `{revision, snapshotId, publishedAt, readable}`. It names an ordinary project-scoped `report` snapshot with org visibility, subject to the same secret refusal, payload quota, retention and revocation as existing shares. Open a readable revision using `GET /snapshots/{snapshotId}`. That response adds `snapshot.packetLineage: {packetId, revision}` only for a stored Portal revision and only after the usual snapshot permission checks. Legacy packets have no lineage metadata. No public link, submission ID or content hash is returned. A deleted, expired or revoked snapshot keeps its place in the history without being openable.
* Exact replay of the same packet, submission ID, base and reviewed content returns the original receipt, even after newer sends. Replay never creates another snapshot. Reusing an ID with changed content or base is `409 packet_submission_changed`; a different submission at a stale base is `409 stale_packet_revision`. Both carry `detail.latestRevision`. Only the author can write revisions; the caller must still have project access and snapshot-create permission.
* `GET /projects/{project}/research-packets/{packet}/submissions/{submission}` → `{packetId, receipt}`. Only the author with current project access can look up a send after an uncertain response, without sending the content again. An unknown or inaccessible submission answers `404`; lookup does not publish or retry it.
* `GET /projects/{project}/research-packets/{packet}?before=` → `{packetId, revisions, nextBefore}`, newest first, at most 50 metadata-only receipts. Pass `nextBefore` as the next exclusive revision cursor until it is null. Project viewers can read; an unseen project or unknown packet answers `404`. Legacy snapshots still open independently. Portal Shared shows the version history and offers “Revise this packet” only to the author on the newest readable copy. Browser reloads that exact base before showing the preview. A refusal leaves the earlier copy unchanged; an uncertain send can be checked without publishing again.

### Search this project (Prompt 24)

`GET /projects/{p}/search?q=` → `{project: {id, name, workspaceId, workspaceName}, query, results: [Result], total, truncated}` answers what the caller can find in **one** project: task titles on its board, published notes, and shared Browser research packets. It reads the live records each time (there is no team index and nothing is copied), and it is kept separate from workspace-wide search.

* The caller needs `ViewProject` on `p`, checked on every call. Otherwise it is `404` (the project's existence stays hidden), so a newly revoked membership stops results immediately. Task titles also need `ReadTasks`. Task notes are never returned.
* Notes and packets are the project's live, `org`-visibility snapshots of kind `note` and `report`. Research packets are `report`s whose body has `type: "research-packet"`. `link` snapshots, workspace-only snapshots and other projects' snapshots never appear, even for their author or an org admin.
* `q`: at most 200 characters, case-insensitive substring. It is matched on the task title, the note's title and text, and the packet's title, page titles, URLs and notes. An empty `q` lists everything shared in the project. Newest first, at most 100 results.
* `Result`: `{source: "task"|"note"|"packet", id, title, snippet, updatedAt, createdBy?, revision?, packetId?, historical, supersededBy?, projectId, projectName}`.
* **Current vs historical.** A versioned packet uses only its recorded Portal packet ID for lineage. Standalone legacy packets are never treated as revisions of one another by title, and there is no backfill. Notes still use their base title. The newest readable revision is current for search; when it is revoked or expires, the previous readable one becomes current. History continues to show the unavailable revision separately.
* Opening a result goes through the normal checks (`GET /snapshots/{id}`, `GET /tasks/{id}`). A result that was revoked, expired or deleted, or that is no longer visible, is `404` there.

Published `data` policies may set `defaultSnapshotRetentionDays` and `maxSnapshotRetentionDays` to positive integers. When expiry is omitted, the default is applied (or the existing 30-day default if unset), capped at the configured maximum. Explicit `expiresAt` or `expiresInSec` beyond the maximum returns `400 invalid_input`.

## Human run handoffs (Prompt 43)

* `POST /orgs/{org}/handoffs {projectId, runId, toUserId, summary, expiresInSec?}` → `{handoff}`. One outstanding offer per run. The sender and recipient must be active project members or managers. The summary carries only `task, note?, completedSteps, evidence, decision, nextSteps, localOnlySteps`: steps are `{id,title}`, evidence lists authorized snapshot IDs, and the decision is `{question,options}`. The API refuses unknown fields and credential-like text; the summary is capped at 32 KB.
* `GET /orgs/{org}/handoffs` → `{sent, received}`; `GET /orgs/{org}/handoffs/{id}` → `{handoff}` for a participant who is an active member and can open the project; others get `404`, and the list leaves the offer out. Someone no longer in the project can still decline or withdraw their offer; the answer then has its state with the written fields empty. A record has `version, status, from, to, projectId, task, note, completedSteps, evidence, decision, nextSteps, localOnlySteps, expiresAt, choice, continueStep`. Status is offered, accepted, declined, withdrawn or expired. Evidence is readable only under the snapshot's normal rules; taking the offer grants nothing.
* The recipient may `POST .../{id}/accept {version, choice?, continueStep?}` or `POST .../{id}/decline {version, reason?}`. The sender may `POST .../{id}/withdraw {version, reason?}`. A stale decision is `409` and must not be replayed automatically. Accepting with inaccessible evidence or a step tied to the original device is refused. An agent cannot submit one of these human decisions on another person's behalf.
* `GET /orgs/{org}/handoffs/{id}/continuation` → `{preview}` for the accepted recipient only. Portal rechecks project membership and referenced evidence. The result is read-only: handoff/project/version identifiers, shared title and note, the question and recorded answer, completed step titles, selected portable step if any, and an evidence count. It never includes the original run, local-only steps, credentials or grants, and opening it does not start work.
* The preview also returns `preparation: null | {successorId, instruction, preparedAt, state:"prepared"}`. An explicit `POST .../continuation/prepare {version, requestId, instruction}` reserves one recipient-owned draft for the accepted handoff. An exact replay returns the same receipt, while different work is refused until the existing draft is discarded. `POST .../continuation/cancel {version, successorId}` only discards that exact draft and leaves a request tombstone so a late retry cannot recreate it. Neither route dispatches a run or transfers permissions.
* The recipient can explicitly `POST .../continuation/start {version, successorId, dispatchId}` for the exact preparation, which returns a one-use `dispatch` receipt. No read or repeated start hands out a receipt. Once reserved, it cannot be discarded as an unsent draft and remains `unconfirmed` until it is explicitly closed or `POST .../continuation/finish {version, successorId, dispatchId, output}` records its text result. The UI runs one text-only call through the recipient's chosen model, with no tools or inherited runs. Agent requires a Mini host that advertises the one-shot text-only model mode; that mode disallows provider retries, fallbacks and coding-agent providers. Results and instructions stay out of the audit trail; authorization and evidence are checked again for each route. Missing confirmations never replay work.
* On Portal versions advertising `supportsCloseUnconfirmed` in the continuation preview, the recipient can explicitly `POST .../continuation/close {version, successorId}`. This only closes a started attempt with no saved result. It does not prove the model never ran. The exact receipt `{closedAttempt:{successorId,state:"closed_unconfirmed",startedAt,closedAt}}` can also be read with `GET .../continuation/closed/{successorId}`; neither route returns the recorded instruction, output or dispatch ID. The preview includes the latest such receipt separately from the active preparation. A finished attempt cannot be closed, and a late finish cannot change a closed attempt. To prepare a separate step after closure, submit a fresh `requestId` with `afterClosedSuccessorId` equal to the latest checked closed receipt. This only prepares a draft, never starts a model.
* **Requests → Handed-over work** displays received and sent offers and records human decisions. In the Agent Plan view, a review parked in its Portal project can send an explicitly reviewed title, note and decision to one teammate. Agent reserves a unique offer reference before posting; **Check Portal** uses the sender’s offer list and never posts again. A confirmed declined, withdrawn or expired offer may be returned to local review; acceptance or an unknown send keeps it parked. The preview intentionally does not copy the plan or private run data. The accepted recipient can open **Preview in Agent** inside the original Portal project. They can save or discard a reviewed next step there. Accepting, previewing and preparing never dispatch a run.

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
| `GET /document-reviews/{id}` | → `{review: {id, title, orgId, workspaceId, projectId, createdBy, createdAt, latestRevision, canRevise}, revisions: [Revision], comments: [Note], commentReceipts: 1, replyReceipts: 1}`. Older Portals may omit the receipt flags. |
| `GET /document-reviews/{id}/revisions/{n}[?pdf=1]` | → `{review, revision: Revision, textLayer, pages: [{page, text, hasText}], pdf?}`: the accessible text fallback, and the bytes on request. A revoked or expired revision is `409 revision_unavailable`. |
| `POST /document-reviews/{id}/comments` | `{revision, contentHash, page, quote?, prefix?, suffix?, body, requestId?}` → `{comment: Note}`, plus `requestId` and `created` when keyed. `contentHash` is the revision's `sha256` (`409 version_mismatch` otherwise); the revision must be live (`409 revision_unavailable`). `quote` (≤ 400 characters) must be on that page after whitespace is collapsed (`400 quote_not_on_page`); on a page with no text it is `400 no_text_layer` (comment on the page instead). `prefix`/`suffix` (≤ 80) are kept only when they surround the quote there. `body` 1–4,000 characters, scanned for secrets. |
| `GET /document-reviews/{id}/comment-requests/{request}` | → `{requestId, commentId, revision, contentHash, page}` for the author of that exact send, subject to current project access. An absent request is `404` (“Review comment request not found.”). No comment text or quote is returned, nothing is created and the response is not cacheable. |
| `POST /document-reviews/{id}/comments/{c}/replies` | `{body, requestId?}` → `{reply: {id, body, author, createdAt, cites}}`, plus `requestId` and `created` when keyed. A reply cites its note's revision, hash, page and passage. |
| `GET /document-reviews/{id}/reply-requests/{request}` | → `{requestId, replyId, commentId, revision, contentHash, page}` for the author of that exact reply with current project access. An absent request is `404` (“Review reply request not found.”). No body or quote is returned, nothing is created and the response is not cacheable. |
| `GET /projects/{p}/document-reviews` | → `{reviews: [{id, title, createdBy, createdAt, latestRevision, comments, onOlderRevisions}]}`, newest first. |

* When `commentReceipts: 1` is advertised, give each deliberate send a new random `requestId` (16–80 ASCII letters, digits, `_` or `-`). Resubmitting the same request ID in the same review as the same author with the same accepted body and anchor returns the same comment with `created: false`; reusing it for different accepted content returns `409 comment_request_conflict`. Live revision and normal input checks still apply to POST, including exact retries. To resolve uncertain delivery, prefer the read-only receipt; an identical comment from an earlier action does not prove this one arrived. Clients that omit `requestId` retain the original behavior.
* When `replyReceipts: 1` is advertised, reply request IDs use the same format but are separate from top-level comment IDs. Repeating the same ID as the same author in the same review returns the original reply only when the parent comment and accepted body match; otherwise the POST returns `409 reply_request_conflict`. Checking a receipt never posts a reply. Clients that omit the ID retain the original behavior.
* `Revision`: `{revision, fileName, sha256, bytes, pages, textPages, snapshotId, readable, createdBy, createdAt}`. `readable: false` once its snapshot is revoked or expired; its notes stay listed.
* `Note`: `{id, revision, contentHash, anchor: {kind: passage|page, page, quote, prefix, suffix}, body, author, createdAt, outdated, onLatest, cites, reference, replies}`. The anchor never changes. `onLatest` reports the note against the latest revision: `{revision, state, pages, reason?}` with `state` `current`, `same_page`, `moved` (the passage, or the page's text, is on `pages`), `not_found`, or `unknown` (`reason`: `no_text_layer`, `revision_unavailable`). A page note is followed by its page's text hash, so a page without text is `unknown`.
* `cites`: `{revision, contentHash, page, quote, text}`, `text` being `[Title, rev 1, p. 2] “quote”`. `reference`: `{reviewId, revision, page, quote, commentId}`: what a client sends to open Reader there (Reader: intent `open.review` with `{review: reference}`). No file path appears anywhere.
* Audit: `document_review.share`, `.revise`, `.comment`, `.reply` (target kind `document_review`; never the text). Revisions also audit `snapshot.create`. A project export does not offer a revision's snapshot as an artifact and lists "Document reviews (revisions, notes and replies)" as staying behind, since each note is tied to its revision. The Portal app's Shared view shows a revision as its page text, never the base64.
* Stored shape: `doc_reviews(id, org_id, workspace_id, project_id, title, created_by, created_at)`; `doc_review_revisions(review_id, revision, snapshot_id, file_name, sha256, bytes, page_count, page_hashes_json, created_by, created_at)`; `doc_review_comments(id, review_id, revision, content_hash, page, quote, prefix, suffix, page_text_hash, body, parent_id, author_id, created_at)`. All cascade with the project.

## Agent service directory

* `GET /workspaces/{ws}/agent-services` returns `{offered, managed, canManage, requesterTeams}`. A requester must be able to work in that workspace and see only listings explicitly offered to it. Team leads also see their own managed listings, including retired entries. Public fields describe the team, named owner, required inputs, output, expected lead time and exclusions; a management view adds the opted-in requester team IDs and whether the caller can revise each listing. Only team leads receive the other team choices. No board, run or credential is shared.
* `POST /workspaces/{ws}/agent-services` publishes revision 1 as the authenticated team lead and makes that person the named owner. Body: `{name, requiredInputs, output, leadTimeDays, excludes, requesterWorkspaceIds}`, with 1–12 other teams in the same org.
* `PUT /workspaces/{ws}/agent-services/{id}` with `{expectedRevision, listing}` appends a revision if the owner is still a team lead. `POST /workspaces/{ws}/agent-services/{id}/retire` with `{expectedRevision}` appends a retirement marker when called by a team lead. An outdated revision is rejected; previous revisions are not rewritten.
* `GET /workspaces/{requester}/agent-services/{id}/revisions/{revision}` previews only the current, active, eligible revision. A newer revision returns a conflict; a retired, inaccessible or ownerless listing is unavailable. Opening the directory does not submit or start work.

* `POST /workspaces/{requester}/agent-services/{id}/revisions/{revision}/request` submits a work order to that revision’s provider. Send `{objective, acceptance, links?, key}`; the destination is derived, not accepted from the body. The request and its immutable `order.service` association are saved together. A retry with the same key, requester and exact request returns the original order, even if the service was revised or retired. Using the old revision with a new key is refused. The order starts at `submitted`; the receiving team's usual accept/decline controls still apply.

* `GET /workspaces/{requester}/agent-services/{id}/revisions/{revision}/receipt?key=…` checks a request without sending it. Only the original authenticated requester, while they can still see the requesting workspace, can recover the matching work order. Returns `{state:"recorded",order:{id,status,to,service}}` even if the offering has changed or retired. `{state:"unconfirmed"}` means no matching receipt is visible yet; it is not proof that a delayed original send was cancelled. No draft text, sharing action or dispatch is part of this lookup. The Portal app saves a private local receipt before sending, with only the operation identity and a fingerprint of the request, not the draft itself. After reopening, checking the receipt is a separate read-only action. A retry needs the exact original fields and keeps the same key.

### Service stewardship

* `POST /workspaces/{provider}/agent-services/{id}/stewardship` with `{toUserId, expectedRevision}` offers the current listing to another eligible team lead. One offer may be open at a time. `GET` on the same route shows the current offer to authorized leads or its named recipient, plus counts of awaiting decisions and accepted service orders.
* The stewardship GET also returns `workReview` to current providing-team leads. It counts `acceptedChecked` (up to 100), `acceptedUnchecked`, `assignmentNeedsReview` and `knownExecutionNeedsReview` only for that service's linked accepted orders. The last count means a registered Agent or an unresolved recorded test dispatch, not an observation of private execution (`privateExecution: "not_observed"`). The two review counts may overlap. No IDs, private records or new authorities are returned in this breakdown.
* `POST /workspaces/{provider}/agent-services/{id}/stewardship/{offer}/accept` is for the named recipient while they still lead the provider workspace. It appends a new listing revision with the recipient as owner only if the reviewed revision is still current. The recipient may decline, and a lead may cancel, using the corresponding action in place of `accept`. Repeating the same completed action returns its receipt. No existing orders, running work, schedules, credentials, grants, or approvals are reassigned or copied by this operation.
* `GET /workspaces/{provider}/agent-services/{id}/stewardship/{offer}` reads that exact offer as its named recipient, provided they can still see the workspace. It also works after a later offer supersedes it. It never repeats or confirms an unfinished decision; `state: "offered"` means the outcome is not yet recorded.


### Synthetic service rehearsal preview (Prompt 106)

`GET /workspaces/{provider}/agent-services/{service}/revisions/{revision}/rehearsal-reviewers?reviewerWorkspaceId={team}`
lets only the current service owner discover eligible leads in one allowed receiving team.
It returns current service and team labels plus up to 30 reviewer IDs and display names only. Different people may
have the same display name. Use `nextAfter` as `after` for the next page. A revision change requires reopening the listing.
The list is not cacheable and does not publish or grant access; the Preview and Share steps still recheck eligibility.

`POST /workspaces/{provider}/agent-services/{service}/revisions/{revision}/rehearsal-preview`
accepts at most 32 KiB and performs a read-only check. Only the current service owner with current team access may prepare it.
Send `{reviewerWorkspaceId, reviewerId, comparison}`. The receiving team must be a different requester team already allowed by the service.
The reviewer must be a distinct current lead of that team and belong to it. A stale service revision returns `409`.
The preview itself is not visible to the reviewer and does not publish.

`comparison` has `kind: "mini.agent.shadow-review.v1"`, `fixtureDigest`, both named lane profiles and exact lane settings,
and the three named synthetic cases. Each scored lane carries only pass/fail, known failed checks, calls, policy denials and local replay time.
The projection does not include token usage, actual spend, prompts, log text, private paths, or arbitrary fields. This is not the raw evaluator file.
The response contains the normalized comparison, both workspaces, designated reviewer, exact service revision,
a `comparisonDigest` for the canonical projected facts and a `reviewBinding` that also covers the actor, service revision and destination.
It reports `failed`, `incomplete`, `published: false` and `portalVerifiedReplay: false`. Portal verifies scope and shape, not that an Agent ran.
No comparison, acknowledgement or Gateway change is saved by the preview.

`POST /workspaces/{provider}/agent-services/{service}/revisions/{revision}/rehearsals`
explicitly publishes `{requestId, reviewBinding, preview}`, where `preview` is the exact body above.
The current owner must still be allowed to share with that reviewer. Portal recomputes the binding before saving the
immutable comparison as a new publication. An exact retry using the same service, author and request ID returns that
publication with `repeated: true`; a changed review under the same request is `409`. Version changes do not overwrite earlier publications.

`GET /agent-service-rehearsals/{id}` returns `{publication, decision}` only to the original author with current provider-workspace
access or the designated reviewer while they are still eligible in the receiving workspace. Other readers get `404`.
`GET /workspaces/{provider}/agent-services/{service}/rehearsal-requests/{request}` is the author's private exact receipt.
It returns `{requestId, publication}` without sharing again, even after the listing moves to a new revision. These reads
are not cacheable. Publishing never changes a service, Gateway settings or provider configuration. No review decision
is implied by a publication.

`POST /agent-service-rehearsals/{id}/decision` accepts `{reviewBinding, decision}`. Only the designated, still-eligible
reviewer can explicitly record `acknowledge` or `request_changes` for that exact saved publication. A first decision
cannot be replaced; an identical retry returns it with `repeated: true` and does not write a second audit event.
A mismatched binding or a competing decision gets `409`. The shared GET returns `decision: null` until reviewed,
then the exact publication ID, binding, designated reviewer, decision and recorded time. Later publications are
independent. This does not execute a model, start a work order, or change any settings.

`GET /agent-service-rehearsals/{id}/pilot-readiness` is a non-cacheable check for the author while they still own the exact current service revision.
It reports `ready_for_pilot_review` or `blocked`, the saved comparison and fixture digests, candidate configuration and named missing or failed evidence by lane and team.
It also checks that the two configurations differ and the current receiving lead acknowledged this exact comparison. A stale service revision is refused.
This is synthetic replay evidence (`portalVerifiedReplay: false`), not a pilot decision or a rollout action.

`GET /workspaces/{workspace}/agent-service-rehearsals?direction=sent|received` lists up to 20
non-cacheable summaries, newest first. Each shows only the publication ID, saved service revision/name,
other workspace name, publication time and decision label. Use `nextBefore` as `before` for the next page.
The cursor must belong to the same actor, direction and workspace. Sent lists filter to the signed-in
author; received lists filter to the exact reviewer and recheck their receiving-workspace eligibility.
Open the exact publication GET for its frozen comparison and decision receipt.


## Cross-team work orders

One team (a workspace) asks another team in the same org for a piece of work. Neither side joins the other's workspace: the order is the only thing both teams read, and it carries only what each side put on it. Nothing of either workspace's board, chats or artifacts travels with it.

A **lead** of a team is a workspace admin, or the workspace's named lead (`leadUserId`) while they can still work on its tasks. Membership is checked on every call, so someone who leaves a team loses its orders at once, and the team keeps them.

* `GET /workspaces/{ws}/work-orders` → `{sent, received, teams}`. Anyone who can see the workspace. `teams` is the other workspaces of the org as `{id, name}` only, and only for callers who may send; otherwise `[]`.
* `POST /workspaces/{ws}/work-orders {to, objective, acceptance, links?: [{label?, url}], key?}` → `{order, duplicate}`. Anyone who can work on the workspace's tasks (not guests).
  * `to`: another workspace of the same org. `objective`, `acceptance`: required, at most 2000 characters. `links`: at most 10, `http(s)` only, URL at most 2000 characters, label at most 120.
  * **Secrets are refused.** A credential in the objective, the acceptance condition or a link is `400 invalid_input`; nothing is stored.
  * **Duplicates.** Repeating a `key` (at most 120 characters) returns the first order with `duplicate: true`; the same key with different content is `409 conflict`. With no key, the same requester repeating the same still-open request also gets the first order back.
* `GET /work-orders/{id}` → `{order}`. `404` for anyone on neither team (the portal never says whether it exists).
* `GET /work-orders/{id}/timeline` → `{workOrderId, events, earlierEventsOmitted, coverage}`. Same audience as the order.
  Events are ordered by their recorded time with stable IDs and stable tie handling. An event identifies its source
  record and revision where relevant, not the document body. The response joins retained order, evidence grant and
  delivery milestones, plus retained release approval and publication milestones. Earlier approvals are historical, not
  permissions for current terms. The release view here omits document text, approval bindings, project IDs and reasons.
  An explicitly shared fixed test result contributes one `fixture_result_shared` milestone at its publication time.
  It uses the already shared publication ID, not a pool or job ID, result contents, or private review terms.
  An explicitly published recommendation summary adds one `recommendation_summary_published` milestone for
  its destination delivery revision. Only viewers who can read that saved summary see it. It contains the
  publication time and shared outcome, not the private decision, other provider, reviewer, or rationale.
  It does not accept or reject a report.
  A run outcome supplied by the provider is `reported`, not verified by Portal; no run
  report is `unknown`. An evidence read was recorded when its milestone is present even if the old reader's
  identity was no longer retained. The view does not read evidence or fetch Agent transcripts, private run IDs,
  tool output, or free-text reasons. Coverage reports boundaries it does not reconstruct; it is not a complete audit export.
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
* `GET /work-orders/{id}/evidence-lifecycle` → `{workOrderId, grants, supportsRetainedReportReferences}`. The two work-order teams get only grant ID,
  source title, status, expiry, number of recorded reads, and retention metadata. This endpoint never returns excerpt text,
  model context, a source link, or read identities, even if the grant is active. Requests are non-cacheable and never count as excerpt reads.
* `GET /work-orders/{id}/evidence-grants` → `{grants}`, newest first · `GET /evidence-grants/{id}` → `{grant}`. `404` for anyone on neither team.
* `POST /evidence-grants/{id}/read {runId}` → `{grant, evidence: {title, kind, fromLine, toLine, content, hash, redactions}, modelContext, terms: {runId, expiresAt, shareBack}}`. Decided again on every call: the caller must work on the borrowing team's tasks (`403`; `404` on neither team), `runId` must be the run the grant names (`403`), and the grant must be `active` (`409` with `detail.status` otherwise). `modelContext` is the excerpt framed with its origin and terms, word for word what the lender's preview showed.
* `POST /evidence-grants/{id}/revoke {reason?}` → `{grant, repeated}`. The lender, or a lead of the lending team. Asking again returns `repeated: true` and records nothing.

`grant`: `id, workOrderId, status, side, from, to, runId, source: {snapshotId, title, kind, fromLine, toLine, lines}, bytes, hash, redactions: [{kind, line}], shareBack, expiresAt, grantedBy, grantedAt, updatedAt, revoked: {at, by, reason}?, reads: {count, firstAt, recent: [{at, by}]}, recall: {possible, note}, enforced, evidence, path, can: {read, revoke}`. `evidence` is `{content, modelContext}` only for the original lender while the grant is active, otherwise `null`. All evidence-grant responses are non-cacheable. `status` is worked out when asked: `active`, `revoked`, `expired`, `closed` (the order was declined, withdrawn or delivered), `source_gone` (the snapshot was revoked or expired) or `lapsed` (the lender no longer works in the lending team).

The `retention` metadata separates the source state (`shared`, `revoked`, `expired`, or `unavailable`) from the
grant's `excerptRead` (`grant_scoped` or `unavailable`). `grantRecordRetained` means the grant metadata still
exists; it does not assert physical deletion. `priorReadsCanBeRecalled` and `derivedCopiesTracked` are false.
This status is not permission to fetch a source snapshot or a claim about copies held elsewhere. When the accepted
delivery explicitly declared this grant, its lifecycle summary also returns `retainedReport: {deliverableId, revision,
relationship: "declared_and_accepted"}`. That records a reviewed declaration, not proof that the Agent used an excerpt
or an inventory of other copies. The exact accepted declaration stays visible after the grant or source closes.


**What a grant does not do.** `enforced` is `{reader, run, expiry, revocation: true, recallAfterRead: false, derivedOutput: false}`. Revoking or expiring stops future reads; it cannot take back a read that already happened (`recall.possible` is `false` once `reads.count > 0`, and `recall.note` says so). `shareBack` is the lender's stated term, passed to the model in `modelContext`; the Portal cannot follow what a run derives from the excerpt. A run is named by the caller, not authenticated: the check is that an authenticated member of the borrowing team asked for the run the grant names, and each read records who.

Audit: `evidence_grant.create|read|revoke` (target kind `evidence_grant`; `detail` carries ids, line numbers, `bytes`, `hash` and counts, never the text). A refused read is not recorded. Not on the live event feed yet.

### Deliverables

What a work order is to hand over, and whether the team that asked for it accepted it. A run finishing and the work being accepted are separate facts: the two teams agree a **contract** (an output type, named acceptance checks and a reviewer from the asking team), the providing team **submits** a delivery, the Portal runs the contract's checks on exactly what was sent, and the **reviewer** accepts, rejects with reasons or asks for another revision. The asking team is `requester` (`consuming`); the team doing the work is `provider` (`producing`).

* `GET /work-orders/{id}/deliverable` → `{deliverable}`, the same for both teams; `null` (with `outputTypes`) until terms are proposed. `404` for anyone on neither team.
* `GET /work-orders/{id}/deliverable/revisions/{revision}` → `{workOrderId, deliverableId, currentRevision, canReview, declaredEvidence, revision}`.
  The two work-order teams can read only the selected immutable report with its original check results and recorded decision.
  No other reports, private run transcript or order history are included. Read-only and non-cacheable; missing revision or no access is `404`.
  `declaredEvidence` reports current source state, excerpt availability and count for only that revision's declared
  grant IDs, never source bytes or a link. Source status changes do not rewrite the reviewed revision, digest or decision.
* `POST /work-orders/{id}/deliverable/revisions/{revision}/decision {binding, decision, reasons?}` returns the exact revision view above.
  Decisions are `accepted`, `rejected`, or `revision_requested`. It uses the same reviewer, contract and immutable binding checks
  as the general decision endpoint, requires the selected revision still to be latest, and does not return other reports.
* `GET /work-orders/{id}/deliverable/submission-context` returns the agreed contract version and named checks for the
  authorized provider of open, accepted work. It does not return report history.
* If submission context advertises `evidenceReferenceOptions: true`, the provider can use
  `GET /work-orders/{id}/deliverable/evidence-options?runId={id}` for that named run. The response contains only eligible
  same-order grant IDs, source titles and expiry, never source content or links. A choice must have a prior checked read
  and allow sharing back; preview, send and acceptance still recheck it.
* `POST /work-orders/{id}/deliverable/submit-preview` accepts a draft (`title, sections, evidence?, checklist?, run?, evidenceGrantIds?`).
  It returns its normalized artifact, exact check results and a `reviewBinding` tied to the actor, run, contract and latest
  revision including its recorded decision. It stores nothing and does not run a model.
* `POST /work-orders/{id}/deliverable/submit-reviewed {reviewBinding, draft}` rechecks those terms and any grant references in
  the write transaction. A changed source, review, artifact or contract can refuse the submission; no write fallback occurs.
  An exact retry retrieves its existing receipt rather than creating a second revision.
* The author alone can recover the exact receipt using `GET /work-orders/{id}/deliverable/submissions/{reviewBinding}`,
  with current work-order visibility. The receipt exposes revision number, artifact digest and reported run, not report content.
* `POST /work-orders/{id}/deliverable/{step}` → `{deliverable, repeated}`. Repeating a step that already took effect returns `repeated: true` and changes nothing.
  A report can explicitly declare grants with `evidenceGrantIds`. Each must belong to this order and its providing team,
  match the named run, permit sharing back, have a recorded read, and still be active on submit and on acceptance.
  References are included in the reviewed revision's digest, not inferred from the run ID. No excerpt is copied by adding a reference.


| Step | Body | Who | Effect |
|---|---|---|---|
| `propose` | `{outputType, checks: [{name, kind, value}], reviewer, side?}` | the requester or a lead of the asking team; the accountable person or a lead of the providing team | sets the terms as a new contract `version`, unagreed. `outputType` is `report`. `kind` is `section` (the report has a non-empty section headed `value`), `source` (the evidence cites `value` with a link or a quote) or `checklist` (the item `value` is ticked). `reviewer` is a user id of someone who works on tasks in the asking team. `side` is needed only by someone who speaks for both teams. The same terms again are not a change. Allowed while the order is `submitted`, `clarifying` or `accepted` and the delivery is not accepted |
| `agree` | `{version}` | someone who speaks for the *other* team, not the proposer | agrees to that version. `409` with `detail.version` when the terms changed since they were read |
| `submit` | `{title, sections: [{heading, body}], evidence: [{source, url?, quote?}], checklist: [{item, done}], run?: {id, status}, evidenceGrantIds?: string[]}` | the accountable person or a lead of the providing team | adds a revision and checks it. Needs an `accepted` order and agreed terms. At most 64 KB; a credential anywhere in it is refused with `400`, never rewritten. `run.status` is `succeeded` or `failed` |
| `accept` | `{binding}` | the reviewer | accepts the latest revision and moves the order to `delivered`, with the report's title and its linked evidence as the order's `result`. `409` with `detail.failed` when any check failed |
| `reject` · `revise` | `{binding, reasons: [..]}` | the reviewer | turns the revision down, or asks for another. 1-5 reasons. The order stays `accepted`; the provider may send another revision |

**What this guarantees.**

* *An order with agreed terms is closed by the reviewer's acceptance and by nothing else.* The plain `deliver` step of the work order answers `409` once terms are agreed. A run that reports success changes nothing by itself, and a revision with a failed check cannot be accepted. Terms nobody agreed to bind nobody: until `agree`, the order is delivered as before.
* *Every revision is kept as sent*, with the checks it got and the verdict and reasons it received. Sending again adds a revision; it never rewrites one.
* *Checks do not carry over.* They belong to one revision and one contract version. A verdict must quote the `binding` of the revision it is about: a missing one is `400`, one that is no longer current is `409` with `detail: {binding, revision}`. When the terms change, revisions checked under the earlier version show `checks.superseded: true` and cannot be decided; the same text sent again under the new terms is a new revision, checked afresh.
* *The same delivery sent twice is one delivery*, whoever sends it. If the report and terms match but the caller explicitly names a different run or run status, Portal returns `409` with `detail: {code: "run_report_changed", revision}`. It does not confirm the new run or update the saved revision. A legacy caller that omits the optional run may still check the saved artifact without asserting anything about the run. A revision that was rejected or sent back cannot be sent again unchanged (`409`).
* *Nobody reviews a delivery they sent* (`403`). If the reviewer no longer works in the asking team, a lead of that team decides instead, and the verdict says `stoodIn: true`.

`deliverable`: `id, workOrderId, status, requester, provider, summary: {ran, delivered, checksPassed, verdict, accepted, orderStatus, note}, contract: {version, outputType, checks, reviewer, proposedBy, proposedSide, proposedAt, agreed: {by, at}?}, revisions: [{number, hash, binding, submittedBy, submittedAt, run: {id, reported, verified: false}?, contractVersion, checks: {passed, superseded, results: [{name, kind, value, passed, detail?}]}, verdict: {decision, by, at, reasons, stoodIn}?, artifact}], history: [{at, by, action, note}], can: {propose, agree, submit, review}, createdAt, updatedAt`. `status` is `proposed`, `agreed`, `submitted`, `revision_requested`, `rejected` or `accepted`. `summary` keeps the three facts apart: `ran` is what the run reported (`succeeded`, `failed` or `not_reported`), `delivered` the latest revision number, `accepted` the reviewer's decision.

**Separately reviewed verification.** For a work order with an accepted delivery, `GET /work-orders/{id}/verification-checkpoints` returns the accepted revision's number and binding, what the caller can do, and the visible checkpoints. A provider authorized to submit may explicitly `POST` to the same route with `{binding, requestId, outcome}`. The outcome is `passed`, `failed`, or `unconfirmed`; the request ID is a new local receipt identity (not a private run ID). Only the author and eligible reviewer see pending checkpoints. The named reviewer (or the same eligible substitute as for a delivery) may separately `POST /work-orders/{id}/verification-checkpoints/{checkpoint}/approve {binding}`; a person cannot review their own report. Repeating an exact proposal or approval returns the prior receipt, and changed bindings are refused. Reviewed checkpoints are visible to both authorized teams with `scope: "not_reported"` and `portalObservedRun: false`; approval records that a person reviewed the provider's report, not that Portal observed an Agent, verified any particular check, or changed the original delivery or verdict. Pending reports add no timeline events. Once reviewed, the timeline adds separate reported and reviewed milestones with stable checkpoint identities; the original delivery milestones are unchanged. No run metadata, inputs, outputs or logs are accepted.

A proposal's author can recover its exact receipt without re-posting: `GET /work-orders/{id}/verification-checkpoints/requests/{requestId}` returns `{workOrderId,binding,requestId,checkpoint}`. Others cannot look it up by request ID, even after review. `GET /work-orders/{id}/verification-checkpoints/{checkpointId}` returns `{workOrderId,binding,checkpoint}` with the same visibility as the list. Neither read runs or reviews anything.

**What a deliverable does not do.** The run report is the providing team's own statement: the Portal did not observe the run and marks it `verified: false`. The checks look at the shape of what was sent (a heading, a named source, a ticked item), not at whether it is true; that judgement is the reviewer's. A rejection does not close the order: an accepted work order still ends only by delivery, so after `reject` it stays `accepted` until a later revision is accepted.

Audit: `deliverable.propose|agree|submit|accept|reject|revise` (target kind `deliverable`; `detail` carries ids, the revision number, `hash`, `contractVersion`, `checksFailed` and counts, never the report or the reasons). Retries and refusals are not recorded. Not on the live event feed yet.

### Summaries of cross-team recommendation decisions

A named reviewer can preview the outcome for one destination work order without sharing the other report or the private rationale. The summary is not a delivery verdict, and publishing it never accepts a report.

* `GET /work-orders/{id}/recommendation-comparison/summary-preview?otherOrder=…&leftRevision=…&rightRevision=…` returns the destination preview and an opaque `previewKey` bound to the current saved review, both revisions and the selected destination. The reviewer-only response includes `publication.state`: `ready`, `published` with the matching receipt, or `different_review` without the other receipt. A matching published receipt can be recovered even if the comparison later becomes historical, subject to current reviewer access.
* `POST /work-orders/{id}/recommendation-comparison/summary` with `{otherOrder,leftRevision,rightRevision,previewKey}` is the separate publish step for the named reviewer. The first publication rechecks both current reports and terms. Repeating the accepted publication returns its existing receipt; a different comparison cannot replace a summary already published for that revision.
* `GET /work-orders/{id}/recommendation-summary?revision=…` returns `{summary: {workOrderId, revision, outcome, publishedAt} | null}` to people who can see the destination provider's workspace and to the current named reviewer with requesting-team access. The published summary has no preview key, counterpart work order, evidence or rationale. This does not send notifications or expose the summary through ordinary delivery history.

## Enterprise governance (Wave 10)

* Audit readers may filter `GET /orgs/{o}/audit` by `target` (exact target kind or substring of target id). `GET /orgs/{o}/audit.csv?actor=&action=&target=&since=&limit=` is limited to owner/admin/approver, clamps `limit` to 10,000, returns `text/csv; charset=utf-8`, applies RFC-4180 quoting, and prefixes spreadsheet formula cells beginning with `=`, `+`, `-` or `@` with an apostrophe.
* `GET/POST /orgs/{o}/webhooks`, `PATCH/DELETE /orgs/{o}/webhooks/{id}`, `GET /orgs/{o}/webhooks/{id}/deliveries`, and `POST /orgs/{o}/webhooks/{id}/test` are owner/admin-only. URLs must use `http` or `https`. Creation accepts optional `description` and `events`; omitted events default to `["*"]`. A newly created secret is returned once; subsequent reads show a short mask. Test requests write an HMAC-SHA256 signed test event to the delivery outbox with `status:"pending"` and header value format `X-Mini-Signature: sha256=<hex>`. An embedding host can use `admin::pending_webhook_dispatches` to obtain the URL, payload and signature, send outside the store transaction, then call `admin::record_webhook_attempt` to record the outcome. This build exposes the worker step but does not include a network delivery loop.
* Access reviews are created at org or workspace scope by an org owner/admin or workspace admin. Creation snapshots current members and roles; `title` defaults to `Access review`, and `dueAt` is an optional positive Unix millisecond timestamp. `POST /access-reviews/{id}/items/{userId}/decide` requires `{decision:"keep"|"remove", note, applyImmediately?}`. A removal applies immediately when requested or when `POST /access-reviews/{id}/close` closes the review. Org removals mark a member removed and drop their workspace/project memberships; the final active owner is protected, and only an owner or the operator removes an owner (`403`): on deciding, and on closing, where the owner who decided it counts while they still are one.
* `GET/PUT /orgs/{o}/sso` lets an org owner or admin store OIDC configuration (`{enabled, issuer, authorizationEndpoint, tokenEndpoint, clientId, clientSecret?, scopes, defaultRole, jitProvisioning}`). Leaving `clientSecret` blank on update keeps the saved secret (`clientSecretSet: true`). This configuration does not currently enable OIDC sign-in. The former `/auth/oidc/{org}/start` and `/exchange` routes were removed because the exchange trusted caller-supplied identity claims without verifying them with the provider. So nothing links a provider subject to an account today: `POST /auth/oidc/{org}/exchange` answers `404` and creates or changes nothing, whatever `emailVerified` the caller claims (tests `caller_asserted_identity_cannot_link_an_account` in `crates/mini-portal/tests/idp_onboarding.rs` and `unverified_identity_cannot_obtain_a_session` in `crates/mini-portal/tests/oidc_security.rs`). When OIDC sign-in is built again, it keeps the linking rule of the removed exchange: a new subject is attached to an existing account only when the provider itself asserts the email as verified (its `email_verified` claim, checked with the provider, never taken from the caller) and that account is already a member of the organization; otherwise `403`, with nothing created or changed.
* **Identity provider groups (PL-47).** An identity-provider bridge (SCIM or OIDC; a mock in tests) maps provider groups to workspace roles. All routes need org owner or admin (`403` otherwise); the subject of a group member is the OIDC subject the person signs in with, never a display name.
  * `GET/PUT /orgs/{o}/idp/mappings` `{mappings: [{group, workspaceId, role}]}` replaces the whole list (roles `admin`, `member`, `viewer`; the workspace must belong to the org). `GET /orgs/{o}/idp/grants` → `{grants}`: who has which access and why.
  * `POST /orgs/{o}/idp/preview` `{groups: {group: [subject]}}` writes nothing and returns `{applied: false, gain, change, lose, removeFromOrganization, removalEffects, protected, pendingSignIn, skippedGroups}`. `removalEffects` is `null` unless someone loses access, otherwise `{revokes, keeps}`: removal revokes the access the group gave and, for a person with no other access, ends organization membership, tokens and devices, but everything they wrote keeps its author.
  * `POST /orgs/{o}/idp/apply` `{eventId, groups}` reconciles to the snapshot. `eventId` is required; a replayed id answers `{applied: false, duplicate: true}` and changes nothing. A request with no `groups` is an outage: `{applied: false}`, nobody is granted or removed. A group the snapshot omits is skipped, not emptied.
  * `POST /orgs/{o}/idp/apply-reviewed` adds the exact preview's `reviewBinding` to `{eventId, groups}`; the event ID is at most 128 bytes. A stale review is refused before any access changes.
  * A group preview with `preparedApply: true` supports the server preparation flow below. Clients must not fall back to the older apply route after an uncertain prepared request.
  * `POST /orgs/{o}/idp/prepare-reviewed` takes `{groups, reviewBinding}`. It does not change membership and returns `{eventId, reviewBinding, expiresAt}` for a two-minute server-side preparation. An unchanged live preparation for the same administrator returns the same ID and deadline. Only one live preparation per administrator in an organization is allowed.
  * `POST /orgs/{o}/idp/commit-reviewed` takes `{eventId, groups, reviewBinding}`. It accepts only that administrator's unexpired preparation and rechecks the reviewed impact before applying. A prepared ID is rejected on the older apply routes. After commit, use the read-only reviewed receipt below, not a second commit.
  * `GET /orgs/{o}/idp/prepare-reviewed/{event}` checks the exact prepared event, without writing. It reports `prepared`, `window-elapsed`, `closed` or `applied`, and returns the exact event ID and review binding. A missing or expired history record gets 404, not an assertion that nothing happened. A committed receipt uses the recent-event window; preparations and closures are retained for up to 24 hours after the later of expiry or closure.
  * `POST /orgs/{o}/idp/prepare-reviewed/{event}/close` with `{reviewBinding}` explicitly closes an exact uncommitted preparation after the server deadline. Before the deadline it refuses. The same administrator may repeat the close to read its recorded state; if a commit already won, it returns the existing applied receipt instead. A recorded closure prevents subsequent commits, including after restart or a clock change. It does not undo membership changes.
  * `GET /orgs/{o}/idp/apply-reviewed/{event}` returns `{eventId, reviewBinding, recordedAt}` only to the original administrator, who must still be allowed to manage members in the organization. The receipt contains no group or member data, makes no changes, and remains available within the recent 500-event replay window. Compare both the event ID and review binding with the original confirmation. A missing receipt does not prove an apply never happened; this endpoint does not report current access.
  * `PUT /orgs/{o}/idp/groups/{group}` `{eventId, members, dryRun?}` reconciles only that group and leaves every other group alone. No `members` (absent or `null`) is an outage and removes nobody. An explicit empty list, `members: []`, means everyone has left the group and revokes every grant it gave, so a bridge must never send `[]` when it could not read the group. `dryRun: true` previews.
  * Roles: a person in two groups mapped to the same workspace gets the highest role of the two (`admin` over `member` over `viewer`), always a role some mapping gives and never more. Leaving one group keeps the seat while another still grants it, at that group's role. A seat somebody already had, given by hand with that same role, is not the group's: it stays when they leave the group. Where the group gives another role, its role takes the place of the one given by hand, and the seat then goes with the group. A group missing from the snapshot keeps its grants as they were: it never grants, removes or changes a role, and a reconcile never touches the organization role.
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

## Webhook inboxes

Some platforms (WhatsApp Business first) deliver only by calling a public HTTPS webhook, and a desktop host has no public address. A person makes an **inbox** on the portal, registers its address with the platform, and their host drains what arrived (`service::webhook_inbox`, `http/webhook_inbox.rs`, tests in `tests/webhook_inbox.rs` and `tests/webhook_inbox_logs.rs`).

The portal is a mailbox and nothing more: it stores each request body byte for byte with two of its headers, and never parses, verifies, logs or indexes one. Whether a delivery is authentic is for the host to decide, which has the app secret and gets the exact bytes the signature was made over.

### Owner routes

Ordinary bearer authentication (`Authorization: Bearer <session token>`, the same token every `/me/*` route takes). An inbox belongs to the account that made it, not to an org: nobody else, an org owner or the portal operator included, can list, read, acknowledge or delete it. Another person's inbox id answers `404 not_found`, the same as one that does not exist.

| Route | |
| --- | --- |
| `POST /me/webhook-inboxes {verifyToken, label?}` | Makes an inbox. `verifyToken` is 16 to 256 bytes of text without control characters, chosen by the caller; `label` is at most 80 characters. Returns `{inbox, path, url}`: `path` is `/portal/v1/hooks/<key>` and `url` is that path on the portal's public origin, or `null` when the portal was started without `--public-url`. **The address is in this answer and nowhere afterwards** (only its SHA-256 is stored, and the verify token's). `400 invalid_input` for a bad field (the message never quotes what was sent); `409 conflict` with `detail: {code: "webhook_inbox_limit", max: 4}` at four inboxes. Body cap 4 KiB. |
| `GET /me/webhook-inboxes` | `{inboxes: [inbox], max: 4}`, oldest first. |
| `DELETE /me/webhook-inboxes/{id}` | `{ok: true}`. Removes the inbox and every delivery in it; a drain waiting on it returns `404`. The address then answers like one that never existed. |
| `GET /me/webhook-inboxes/{id}/deliveries?waitMs=&limit=` | `{deliveries: [delivery], more, ackedSeq, readSeq, lastSeq}`: the oldest waiting deliveries in `seq` order. **Reading removes nothing**, and moves the inbox's `readSeq` up to the last `seq` in the page it returns (never down), in the same step that builds the page. `limit` defaults to 50 and is clamped to 1 – 100; a page also stops before the delivery that would take its bodies past 4 MiB (it always holds at least one), and `more` says whether anything was left out. With `waitMs` and an empty inbox the request waits for the first delivery, at most **25 000 ms** (larger values are clamped), then answers with what there is, possibly nothing. At most 4 requests wait on one inbox at a time; a fifth is `429 rate_limited`. |
| `POST /me/webhook-inboxes/{id}/ack {upTo}` | `{acked, ackedSeq}`. Removes every delivery with `seq <= upTo`. Sending it again, or sending an older number, removes nothing and is `200` (`acked: 0`). **Only what a drain has returned can be acknowledged:** a number past the inbox's `readSeq` is `400 invalid_input` with `detail: {code: "ack_past_read", readSeq}` and removes nothing, so a delivery that arrived after the last read, or one cut from a short page, stays until it has been read. A number past the inbox's `lastSeq` (always past `readSeq` too) is `400 invalid_input` with `detail: {code: "ack_past_last", lastSeq}` instead, and removes nothing. Body cap 1 KiB. |

`inbox` is `{id, label, createdAt, lastSeq, readSeq, ackedSeq, lastReceivedAt, pending, pendingBytes}`: `lastSeq` is the newest delivery ever stored, `readSeq` the highest `seq` any drain has returned (kept across a portal restart; `0` before the first read), `ackedSeq` the highest acknowledged, and `ackedSeq <= readSeq <= lastSeq` always. A delivery dropped for its age leaves all three where they were. An inbox made before `readSeq` existed starts with `readSeq` equal to its `lastSeq` at the upgrade. `delivery` is `{seq, receivedAt, headers, bodyBytes, bodyBase64}`: `seq` counts up from 1 per inbox and is never reused; `receivedAt` is unix milliseconds; `headers` is an object of lower-case names holding only `content-type` and `x-hub-signature-256` when they were sent (a value over 512 bytes is dropped whole, never cut); `bodyBase64` is the raw request body in standard base64 **with** padding.

Delivery is at least once: a host that crashes between reading and acknowledging reads the same deliveries again, so it must tolerate a repeat (remember the last `seq` it handled). The intended loop is drain, handle, `ack` the highest `seq` handled, drain again with `waitMs`. Acknowledge a `seq` taken from a delivery that was read, never `lastSeq`: the mark is the inbox's, not the reader's, so with two readers on one inbox either may acknowledge what the other read.

### Public routes

No authentication: the unguessable key in the path (32 random bytes, base64url, 43 characters) is the whole credential. A real address can be told from a guess, by the per-inbox `429` and the `503` that only a real inbox answers with and by how long a large body takes (a real inbox reads it, a guess past 64 KiB is answered unread), so it is the key's 256 bits of randomness, not indistinguishability, that protects an inbox.

Both routes are limited per client address before the key is looked up and before any body is read, so a caller over that limit gets the same `429 rate_limited` with `Retry-After` whether or not the key is anyone's. The client address is derived as for sign-in: the peer address of the connection, or the last `X-Forwarded-For` entry when `MINI_PORTAL_TRUST_PROXY=1`. Behind a reverse proxy set that variable, or every sender shares the proxy's one address and this limit; never set it on a portal that is reached directly, where the header is the caller's own. The limit is twice the per-inbox one, so a platform delivering to one inbox from one address meets the inbox's limit first, and one that delivers from many addresses hardly meets this one at all.

| Route | |
| --- | --- |
| `POST /portal/v1/hooks/{key}` | One delivery. `200` with an empty body when stored, **and equally when the key is nobody's**. A body sent to a key that is nobody's is not kept, and past 64 KiB it is not read: the answer is given from `Content-Length` (`200`, or `413` over 3 MiB) without waiting for the body. The answer to any body over 64 KiB, stored or not, carries `Connection: close`. A body without `Content-Length` (chunked) is counted to its end in both cases. `413 too_large` (`detail: {code: "body_too_large", maxBytes}`) over 3 MiB; `408` when the body takes more than 15 s to arrive; `429 rate_limited` with `Retry-After` over the caller's or the inbox's rate; `503` with `Retry-After: 60` and `error.code: "webhook_inbox_full"` when the inbox is full. Nothing is stored for any refusal. |
| `GET /portal/v1/hooks/{key}?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…` | The registration handshake of Meta-style platforms. Answers `200 text/plain` with the challenge (at most 256 bytes) when `hub.verify_token` is the inbox's verify token; anything else, an unknown key included, is the same `403 forbidden`. Attempts count against the caller's rate and the inbox's. |

### Limits

| | |
| --- | --- |
| Inboxes per account | 4 |
| Body of one delivery | 3 MiB |
| Waiting deliveries per inbox | 1000 |
| Waiting bytes per inbox (bodies and kept headers) | 8 MiB |
| Age of a waiting delivery | 7 days, then it is dropped (hidden at once, removed by the sweep) |
| Rate per inbox, deliveries and handshakes together | a burst of 120, then 5 a second (`RateLimits::webhook_inbox`) |
| Rate per client address, over every key, known or not | a burst of 240, then 10 a second (`RateLimits::webhook_caller`) |
| Body answered on a kept-alive connection | 64 KiB; over it the connection closes after the answer |
| Drain page | 50 by default, 100 at most, 4 MiB of bodies |
| Long-poll wait | 25 s; 4 waiting requests per inbox |

A full inbox refuses the new delivery and keeps the old ones: the sender is told `503` and retries, where dropping the oldest would lose a message without anyone being told.

Creating and deleting an inbox are audited (`webhook_inbox.create`, `webhook_inbox.delete`, no detail). Deliveries are not: a delivery's body, headers, verify token and address are never written to the log, an audit row, an event or an error message.

## Search messages

`GET /orgs/{org}/conversations/search?q=&kind=&workspace=&project=&by=&limit=` → `{org, matches, names, more, partial}`: the messages that hold every word of `q` (1 – 200 characters, words split at spaces, any order and case), newest first. It finds nothing that opening each conversation would not show: only conversations the caller is in and can still see the scope of, and only what was said after they joined. A conversation they are not in is not mentioned, not even as a count. Reading moves no read mark.

* `kind` is one kind of conversation. `workspace` leaves only that workspace's own conversations (not its projects'), `project` only that project's. `by` is a user's id: what they, or a bot of theirs, wrote. `limit` is 20 by default, 50 at most.
* A match is `{conversation, title, id, seq, from, at, text, via?, subject?, cutBefore?, cutAfter?}`. `title` is the conversation's. `text` is the message, or about 600 characters of it around the first word found, cut between words; `cutBefore` and `cutAfter` say where something was left out. An id inside a mention (`@{user:…}`) is never matched, since nobody wrote it. `names` gives what to call the local people in `from` and in the mentions, by address.
* `more`: more messages matched than `limit`. `partial`: not everything was looked at. A search reads at most 20 000 messages, of the 500 conversations with the newest messages first, and of each its newest messages first.

## Questions you asked

`GET /orgs/{org}/conversations/questions` → `{questions, names}`: the caller's own messages of the last 30 days with the subject `question` (a question with answers to pick, `sdk/types/itemQuestion.ts`) in conversations of a workspace or a project they can read, newest first and at most 50. Each is `{message, title, workspaceId, projectId, entries}`: `message` as in a conversation's history, `title` the conversation's, and `entries` those entries of the place's room `core/picks` that are about it, as the room gives them. A closed question is among them; its `ask:` entry says so. `names` has the people who were mentioned or picked, by user id.

## Recover a committed message receipt

`GET /orgs/{org}/conversations/{id}/messages/receipts/{clientId}` returns `{receipt: {messageId, conversationId, clientId, from, seq, at}}` for the signed-in person's own matching committed message, only while it remains visible in that conversation. The host forwards the same read as `GET /api/v1/messages/conversations/{id}/messages/receipts/{clientId}?account=&org=` under the usual messaging grant. Use an opaque ASCII ID (letters, digits, hyphen and underscore, up to 128 bytes). The receipt has no message content, does not move the read marker and cannot send a message. A missing receipt is not proof that an earlier request will never arrive.

## Mark a message

`POST /orgs/{org}/conversations/{id}/messages/{message}/reactions {emoji, on}` puts the caller's own mark on a message or takes it off and returns `{message, seq, marks: [{emoji, by: [userId]}]}`. `emoji` is one of 👍 ❤️ 🎉 👀 ✅, as on a task's comments. `on` says which way, so the same request twice changes nothing. A mark tells nobody, moves no read mark and does not bring the conversation up.

`GET /orgs/{org}/conversations/{id}/reactions?since=&limit=` → `{conversation, canReact, reactions: [{message, seq, marks}]}`: the marked messages among up to `limit` (500 at most, and by default) after `since`, or among the newest, never from before the caller joined. `canReact` is false for someone who may only read, and in a conversation with anyone on another portal or in another org, who would not see a mark: there the `POST` is refused too, as it is on a notice from the portal.

The event `message.reacted` has `{conversation, message, seq}` for whoever may read that message: it says that marks changed, and the marks are read with the `GET`.

The answer of the `GET` also has `canChange`: whether the caller may correct or take back what they wrote there (below).

## Rename a channel

`PATCH /orgs/{org}/conversations/{id} {title, was?}` gives a channel another name and returns `{conversation}`. With `was`, the name it had when the person began, a channel that somebody renamed meanwhile answers `409 renamed` with its name now in `detail.title`. Whoever may change who is in it may: the person who started it, while they may still write in its workspace or project, or an org admin (anyone else in it `403 not_allowed`). It tells nobody and leaves nothing unread; the audit log has `conversation.renamed`, without the names. A direct message and mail keep theirs, and so does a channel started with `open`, which people and apps join by asking for its title.

The event `conversation.renamed` has `{conversation}` for everyone in it: it says that the name changed, and the name is read with the `GET`.

The event `conversation.members` has `{conversation}` for everyone in a conversation when somebody is added to it or taken out, and for the people a new channel starts with. It does not say who. Whoever was taken out gets it too, without its workspace, its project or who did it: they are not in it any more, so the `GET` answers `403 not_a_member`.

## Pin a message

`POST /orgs/{org}/conversations/{id}/messages/{message}/pin {on}` pins a message to the top of its conversation for everyone in it, or unpins it, and returns `{conversation, pins}` as they are then. Anyone who may write there does either. `on` says which way, so the same request twice changes nothing. It tells nobody, moves no read mark and does not bring the conversation up. Ten at most are pinned; an eleventh is refused, and so is a notice from the portal, a message that was taken back, and any in a conversation with someone on another portal or in another org.

`GET /orgs/{org}/conversations/{id}/pins` → `{conversation, canPin, pins: [{message, seq, from, at, text, subject?, cut?, by, pinnedAt}]}`, the one pinned last first, never one from before the caller joined. `text` is the start of the message as it reads now, 300 characters at most, and `cut` is there when it says more. `by` is the id of whoever pinned it.

The event `message.pinned` has `{conversation, message, seq}` for whoever may read that message: it says that the list changed, and the list is read with the `GET`. Taking a message back also unpins it, and says only `message.changed`.

## Announcements

What the people who run an organisation or a workspace tell everyone in it. Whoever may manage the organisation posts to all of it; whoever manages a workspace posts to that workspace. One is for the active people of its place, without guests unless `guests` is `true`. Somebody who joined after it was posted finds it in the list, and on Home only while it is pinned or asks for a confirmation.

- `POST /orgs/{org}/announcements {title, body?, workspaceId?, guests?, askConfirm?, confirmBy?, pinnedUntil?, publishAt?, clientKey?}` → `{announcement}`. `title` is one line of 120 characters at most, `body` Markdown of 10,000 at most. `confirmBy` is a day (`YYYY-MM-DD`), `pinnedUntil` and `publishAt` are ms. With `publishAt` it is planned, and the portal posts it at that time if its author may still post there; otherwise it is `held`. The same `clientKey` again returns the first one.
- `GET /orgs/{org}/announcements?state=&q=&before=&limit=` → `{announcements, next, mayPost}`, the newest first. `state` is `live` (the default), `planned` (held ones too) or `down`; the last two only show what the caller manages.
- `GET /orgs/{org}/announcements/home` → `{announcements, waiting, mayPost}`: what Home shows the caller now (to confirm, then pinned, then new), and how many wait for their confirmation. `mayPost` is `{org, workspaces: [{id, name}]}`.
- `GET /orgs/{org}/announcements/audience?workspace=&guests=` → `{people, guests}`: how many people a new one would reach.
- `GET /orgs/{org}/announcements/{id}` → `{announcement}`. One that is not for the caller is `404`.
- `PATCH /orgs/{org}/announcements/{id} {revision, title?, body?, guests?, askConfirm?, confirmBy?, pinnedUntil?, publishAt?, publishNow?, askAgain?}` corrects one, posts a planned one now, or asks everybody to confirm again. Its place does not change. With an older `revision` it is `409` with `detail.code` `announcement_changed`.
- `POST …/{id}/take-down` and `…/put-back`; `DELETE …/{id}` for good, with who read it, only when it is not up.
- `POST …/{id}/seen` says that the caller opened it. `POST …/{id}/confirm {revision}` says that they read it: the revision they had in front of them, so nobody confirms words they did not see (`409 announcement_changed`).
- `GET …/{id}/readers` → `{audience, seen, askConfirm, confirmed: [{userId, name, at}], waiting: [{userId, name, before}], remindFrom}`, for whoever manages it. Names are given for confirmations only; who merely opened it is a number.
- `POST …/{id}/remind` → `{reminded}`: brings it to the top of the inbox of those who have not confirmed, once an hour at most.

Each has `{id, title, body, workspaceId, workspaceName, author, state, guests, askConfirm, confirmBy, pinnedUntil, publishAt, publishedAt, createdAt, editedAt, editedBy, remindedAt, revision, forMe, mine, seenAt, confirmedAt, toConfirm, askedAgain, canManage, counts?, takenDownAt, takenDownBy}`. In the inbox (`GET /orgs/{org}/notifications?news=1`) one is a row of the kind `announcement` with `announcementId` and `confirm`; a reminder is a new row about the same one. Posting, editing, taking down, reminding and deleting are in the activity log; reading and confirming are not.

## Send later

A message can wait at the portal until a time its writer chose. Until then it is no message: only its writer can read it, no event, count or audit entry tells anybody else of it, and an admin has no way to see it either.

* `GET /orgs/{org}/conversations/later` returns `{later: [...], at}`: everything the caller has waiting in the organisation, the next one first. Each is `{id, conversation, body, subject?, replyTo?, sendAt, createdAt, failed?}`, with times in milliseconds; `at` is the portal's own time.
* `POST /orgs/{org}/conversations/{id}/later {body, subject?, replyTo?, sendAt, clientId?}` keeps one and returns `{later}`. It needs what sending one now needs (`messages.write` there, and being a member). `sendAt` is to come and within a year, else `400`. The same `clientId` again answers with the one that is kept, or `409 {code: "client_id_reused"}` when that is in another conversation. A person has at most 100 waiting in an organisation: `409 {code: "too_many"}`.
* `PATCH …/conversations/later/{id} {body?, sendAt?}` changes the words or the time. A new time also makes one that did not go wait again.
* `POST …/conversations/later/{id}/send` sends it now and answers as sending does. `DELETE …/conversations/later/{id}` cancels it. For anybody but its writer, and once it went, each of these is `404`.

The portal looks every 10 seconds for what is due and sends it as its writer, whether or not any Mini is open. **Who may write there is decided then**, by the same rules as for a message sent at that moment. Taking it off the list and writing the message are one transaction, so it goes once, also when the portal stops half way. One that may not go stays on the list with `failed`, a sentence for its writer, and is not tried again by itself. The same happens to one that a portal which was off is more than a day late with. A fault of the portal's own is tried again for an hour first.

A message that did not go is also a row of its writer's `GET /orgs/{org}/notifications`: `{kind: "message", why: "unsent", id, messageId, conversationId, title, body, createdAt, readAt}`, where `id` and `messageId` are the id it waits under. `title` is `null` when they no longer see the conversation. The row goes when the message does.

The event `message.later` tells the writer's own devices that the list changed. It goes to nobody else and carries nothing.

## Save a message

A person can keep a message for themselves, with a reminder or without. Nobody else learns of it, the writer of the message included.

* `GET /orgs/{org}/conversations/saved` returns `{saved: [...], at}`, the newest first. Each is `{id, conversation, savedAt, remindAt?, remindedAt?, message?}`, where `id` is the message's. The message is read as it is now; it is absent once it was taken back or when the caller can no longer read it.
* `POST /orgs/{org}/conversations/{id}/messages/{message}/saved {on, remindAt?}` saves it (`on: true`) or takes it out, and returns `{saved}`, `null` when it is out. Saving again replaces the reminder, and without `remindAt` there is none. Taking one out works also where the caller can no longer read. A person keeps at most 500 in an organisation: `409 {code: "too_many"}`.

When a reminder is due it becomes a row of the person's `GET /orgs/{org}/notifications`: `{kind: "message", why: "saved", id, messageId, conversationId, title, body, sender, createdAt, readAt}`, with `sender` who wrote the message. It is there only while they may read the message and have it saved. The event `message.saved` tells the person's own devices that the list changed, as `message.later` does.

## Thanks

One person thanks one or more others in a few words. Its writer chooses who sees it.

* `POST /orgs/{org}/thanks {to, words, look?, seenBy, message?, clientId?}` gives one and returns `{thanks}`. `to` is 1 to 20 user ids, not the caller's own; `words` is at most 400 characters; `look` is the picture, one of `thanks`, `help`, `work`, `idea`, `care`, `team`. `seenBy` is `{kind: "org"}`, `{kind: "workspace", id}` or `{kind: "conversation", id}`. `message` is the message it is about, which the caller can read. The same `clientId` again answers with the one that is there. Everybody thanked must be able to open that place, else `400 {code: "not_seen", user}`. Guests give none (`403`), and a person gives at most 50 a day (`429`).
* `GET /orgs/{org}/thanks?user=&workspace=&before=&limit=` returns `{thanks: [...], more, canGive}`, the newest first, at most 50; `before` is the id of the last one had. `user` leaves only those that thank that person, as on their profile, `workspace` only those given to that workspace.
* `DELETE /orgs/{org}/thanks/{id}` takes it away for everybody: its writer, or an owner or admin of the organisation, which is in the audit log without the words.
* `POST /orgs/{org}/thanks/{id}/profile {on}`: a person it thanks takes it off their own profile or puts it back. Off, it is not in `?user=` for anybody but them; it stays in the list of all.

Each is `{id, from: {id, name}, to: [{id, name}], words, look, seenBy: {kind, id?, name?}, at, canRemove, about?: {conversation, message}, onProfile?}`. `about` is there only for somebody who can read that message; `onProfile` only for somebody it thanks.

**Who sees one is asked at every read, for everybody the same**: one for a workspace or a conversation is read by whoever can open that place then, so somebody who left no longer reads it, its writer and the people it thanks included. One for the organisation is read by its members, and by a guest only when it thanks them. No answer counts them or compares people.

Whoever is thanked has a row in `GET /orgs/{org}/notifications` for a month: `{kind: "message", why: "thanks", id, sender, title, body, createdAt, readAt}`, where `title` is the place it was given to. The event `thanks.changed` goes to whoever can see it and to the people it thanks. It carries nothing, and names no actor.

## Ask a poll

`POST /orgs/{org}/conversations/{id}/polls {question, options, multiple?, private?, closesAt?, clientId?}` asks a poll in a channel or a direct message and returns `{message, poll}`. The poll is a message like any other (unread, found, answered, told by `message.created`), with the words `Poll: <question>` and a numbered line for each option, for a reader that knows no polls. `question` is one line of 200 characters at most, `options` 2 to 10 different ones of 100 at most. `multiple` takes more than one choice from each person. `closesAt` (unix ms, within a year) closes it by itself. The same `clientId` again answers with the poll that is there. Whoever may write there asks one; mail takes none, and neither does a conversation with someone on another portal or in another org.

`GET /orgs/{org}/conversations/{id}/polls?since=&limit=` → `{conversation, canPoll, canBePrivate, people, at, polls}`: the polls among up to `limit` (500 at most, and by default) messages after `since`, or among the newest, never from before the caller joined. `at` is the portal's clock. Each poll is `{message, seq, question, options: [{text, votes, by?}], multiple, private, voters, mine, canVote, canClose, closesAt?, closedAt?}`: `mine` is what the caller chose, by place in `options`, and `closedAt` is there once it is closed, also by its time.

`POST /orgs/{org}/conversations/{id}/polls/{message}/votes {choices}` makes `choices` all that the caller chose (`[]` takes the vote back) and returns `{poll, at}`. The same request twice changes nothing. After the poll is closed it is `409` with the code `poll_closed`. A vote tells nobody, moves no read mark and does not bring the conversation up.

`POST /orgs/{org}/conversations/{id}/polls/{message}/close {}` ends it for good and returns `{poll, at}`. Whoever asked it may, and an org admin who is in the conversation.

With `private`, nobody is given who chose what, the author and the admins included: `by` is absent from every answer. It needs at least three people in the conversation (`canBePrivate`), since between two the total says it. The portal keeps each vote with the person who cast it, so that they can change it; whoever runs the portal's computer can read its database.

The event `message.polled` has `{conversation, message, seq}` for whoever may read that message: it says that votes changed or that the poll was closed, and the poll is read with the `GET`. It never has an `actorId`, for any poll: a total that moves right after a name would say how that person voted. Votes are not in the audit log.

A poll's message cannot be corrected (`400`), since people voted on its words. Taking it back removes the votes too, and says only `message.changed`.

## Read one message

`GET /orgs/{org}/conversations/{id}/messages/{message}` returns `{message}` as it reads now, for whoever may read it there: this is how Messages shows the words of a message that a link names. One that is not in that conversation, or is from before the caller joined it, is `404 not_found`, and a conversation the caller is not in answers as its other routes do. It moves no read mark.

## Correct or take back a message

`PATCH /orgs/{org}/conversations/{id}/messages/{message} {body}` gives one's own message other words, and `DELETE` on the same path takes it back. Both return `{message}` as it reads now, in its place: `edited` (ms) on one that was corrected, `removed` (ms) on one taken back, whose `body` is then "This message was taken back." and whose subject, mentions, marks and inbox lines are gone. The same words again change nothing.

- Only the person who wrote it (`403`), and only a channel or direct message with everyone in this org: mail stays as it was sent, and a copy on another portal would not change (`400`).
- A message with a `subject`, such as a question, is only taken back, since its answers are counted by its lines.
- A correction tells whoever is newly named in it, and takes the line out of the inbox of whoever no longer is. It tells nobody else, and moves no read mark.

The event `message.changed` has `{conversation, message, seq}` for whoever may read that message; the words are read with `GET …/messages?since={seq - 1}&limit=1`. The portal also drops the words from the `message.created` it kept, so a late reader of the event log reads the message as it is now.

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

Sending (`POST …/{id}/messages`) stores the message and, in the same transaction, one outbox row per destination; the answer does not wait for delivery. An org has at most 10,000 rows waiting to be delivered and a person 1,000: past that, a message for anyone outside the org is `429` with `detail.code: "outbox_full"` and `Retry-After` (mail inside the org is not affected). A message from outside carries `origin` (the portal's host, or `local` for another org here). A person who leaves the org stays in the member list of its old direct messages and mail, as before, and gets nothing through the loopback. They and their bots are taken out of its channels, so back later they are in a private one only when somebody adds them. Somebody who is taken off a workspace or a project, or loses the role that showed it to them, leaves the channels there that they see no more in the same way.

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
  * **Lead (`view: "lead"`)**, while they can open every project in it (some of them: the limited view; none: `404`), also gets `atRisk` (each with `reasons`: `late_blocker`, `reopened_blocker`, `blocker_due_after_dependent`, and `decisionOwner`: the blocker project's lead, else the portfolio lead), `review` (the last review, if any), `removedSince` and, per item, `changes` since that review: `added`, `due_changed` (with `previousDue`), `completed`, `reopened`, `retitled`.
  * **Limited viewer (`view: "limited"`)** gets shared items only (title, due, done, late) and a dependency only when both ends are shared. No notes, unshared titles, counts, review mark, risk or owner. A stranger, or someone who is no longer an active member, gets `404`, never `403`.
* `POST /portfolios/{id}/reviews` `{reviewVersion}` → `{review}`. Lead only. Pass the lead-only version from the displayed `GET /portfolios/{id}` response. Portal records a snapshot of due dates, done state, titles, dependencies and shares; the next read marks what changed since. A missing version returns `409` (`portfolio_review_version_required`); update the client so it sends the displayed version. A stale version returns `409` (`portfolio_review_stale`); refresh and explicitly review the updated view. A viewer gets `403`.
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

* Policy area `publishing`: `{approverCanApproveOrg: bool, publishRequires: "member"|"developer", reviewOwnPublish: bool, memberShare: bool}`; policy area `devices`: `{approval: "auto"|"if_compliant"|"manual", minVersion?, …}` (migration 6 rewrites `requireApproval`; PL-4).
* `POST /packages/{id}/versions/{v}/listings {scopeKind, scopeId?, availability?, people?}` — list an existing version in another scope (publisher only).
* `GET /agent-requests/{id}` — requester (while in the org) or deciders (hosts poll it). `GET /health` — open.
* Env `MINI_PORTAL_CLOSED=1` disables self-service registration and org creation (invites only).
* Extra columns: `package_versions.blocked_at`, `package_versions.blocked_by` (operator-wide block), `org_members.offboard_at`, `org_members.transfer_to`, `invites.accepted_by`, `packages.updated_at`, `listings.org_id` (owning org for queues and counts).
* `require` returns `not_found` (not `forbidden`) when the caller cannot see the org/workspace/project at all.

## Hosting (D8)

The same binary and code serve both setups; nothing is a build option. Covered by `crates/mini-portal/tests/hosting.rs`.

* **One organisation on a server of its own.** Start with `mini portal --closed` (or `MINI_PORTAL_CLOSED=1`): self-service registration and org creation are off, so people join by invite only. Register the operator with the setup code (see below), create the org, then invite everyone else. `--closed` and the variable mean the same; the flag wins when both are given (`--closed=false` opens a portal whose environment says closed). Without either, the operator chooses it in a browser or in the Portal app (§ Portal settings).
* **Several organisations on shared hosting.** Start without `--closed`: anyone may register and create an org. Orgs are isolated: a member of one gets `404` (not `403`) for every route of another, org slugs are unique on the whole server, and policy, skills, devices, invites, audit and app configuration are per org. The first account is the operator (server-wide package blocks, and creating orgs when the server is closed); being the operator gives no access to another org's data.
* **Not done.** Postgres (the SQL is portable and the store is behind the `Tx` trait, but only SQLite exists) and general per-org quotas (total storage, members, rate limits). The snapshot payload allowance is narrower than total storage. A single portal process is a single writer: scale up, not out.

### First run: the operator setup code

A new portal must not be taken by whoever reaches it first, so the first account needs a **one-time setup code**.

1. On start, a portal with no operator creates a code (25 characters from a 32-symbol alphabet, 125 bits, shown as `ABCDE-FGHJK-...`), keeps only its SHA-256 hash (table `setup_code`, one row), and prints it **once** on the console with instructions. It is never logged, stored in the clear or returned by the API.
2. The operator registers with `POST /auth/register {email, name, password, setupCode}`. The code is compared in constant time, ignoring case and separators, and is checked and used up in the same transaction that creates the account, so two requests cannot both use it. Without it: `403` with `detail.reason` `setup_code_required`; wrong: `setup_code_invalid`; older than 24 hours: `setup_code_expired`; none pending: `setup_code_missing`. A refused attempt creates nothing and does not use the code up. The Mini host forwards `setupCode` from `POST /api/v1/accounts` (`register: true`).
3. The code ends when it is used or after 24 hours. Later accounts (members signing up on an open portal, people accepting invites) never need one, and a used code does not make a second operator.
4. Lost or expired: on the server, run `mini portal setup-code --rotate [--data DIR]`. It opens the portal's database directly (so it works only where the data directory is), replaces any pending code and prints a new one. It refuses once an operator exists. A restart of a portal that still has no operator also replaces the code, and prints it.
5. A portal that already has an operator is unaffected: it creates no code at start, and sign-in and sign-up work as before. `--seed-demo` creates its operator in-process and needs no code.

Covered by `crates/mini-portal/tests/setup_code.rs` and `hosting.rs`.

#### The setup page

`GET /setup` is a small web page served by the portal: the operator's account, the team and its first workspace, who may join, and the first invitations, with no Mini needed. The server prints a link to it, `<address>/setup#code=<setup code>`; the part after `#` is never sent to a server, so the code stays out of request and proxy logs. The page keeps the code, the password and the sign-in in its own memory only, and uses the ordinary `/portal/v1` calls. Once the portal has an operator the page asks for that account and shows the settings below. `GET /` leads there while there is no operator, and afterwards says what the address is, with a link to get Mini.

`GET /portal/v1/setup` (no sign-in) → `{needsOperator, openSignUp}`.

#### Portal settings

`GET/PATCH /portal/v1/admin/settings` (operator only) → `{settings: {publicUrl: {value, fixed}, signUp: {value: "open"|"invite", fixed}}}`. `PATCH` takes `{publicUrl?: string|null, signUp?: "open"|"invite"}`; an unknown field is `400`. A change is in force at once and is kept in `portal_settings`.

* `publicUrl` is the origin people open (`https://portal.example.com`, no path): used in invitation links and as the browser origin the API accepts. `null`: invitations are codes without a link. Federation reads it when the portal starts.
* `signUp: "invite"` is what `--closed` does: no account without an invitation, and only the operator creates organisations.
* What was given where the server is started (`--public-url`, `--closed` or their variables) wins and is `fixed: true`; changing it answers `409` with `detail.reason: "set_at_start"`.

Covered by `crates/mini-portal/tests/integration/setup_page.rs`.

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

* `GET /orgs/{o}/gateway` → `{gateway, usage, canManage, supportsConditionalSave}`. Any active member; only org owners/admins see `keyHint` (`…WXYZ`) and `baseUrl` on providers, and raw `secret` values are never returned, logged, audited, or emitted on the event stream.
* `PUT /orgs/{o}/gateway` `{expectedUpdatedAt?, enabled?, defaultModel?, allowedModels?, monthlyBudgetMicros?, perMemberDailyMicros?, workspaceBudgetsMicros?, providers?: [{id?, kind: "anthropic"|"openai"|"custom", baseUrl?, secret?}]}` → `{gateway, usage, canManage, supportsConditionalSave}` (org owner/admin). If `supportsConditionalSave` is true, send the exact `gateway.updatedAt` last reviewed as `expectedUpdatedAt` (`null` if no settings have been saved yet). A mismatch is `409 conflict` with `detail.reason: "gateway_changed"`; it writes no settings and creates no update audit or event. Re-read and review before trying again. Omitting `expectedUpdatedAt` preserves unguarded legacy writes; an older Portal may ignore it, so clients must check the capability. Omitting `secret` on an existing provider preserves its stored secret; `secret: null` clears it; `baseUrl` must use `https://`. Audit `gateway.update`; org event `gateway.updated`.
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
* Updated hosts send a fresh `v2:<device>:<nonce>` as the existing `host` field for each claim and keep that exact value for its transitions and renewals. A takeover on the same device needs a different value. Portal rejects expired v2 renewals and results even before another device claims the work. A client stops an unconfirmed run 14 minutes after the last successful request began. Portal allows takeover after 15 minutes. Legacy identities retain the previous late-renewal behavior until takeover. This protects acceptance of a result. An external operation already in progress can still have an unknown outcome.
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

## Workspace access requests

A member asks to join a workspace they are not in; its admins decide. A workspace is invisible to org members outside it
(404), so this is the one narrow window onto it: `GET …/workspace-access` gives a non-guest, non-admin member the *names*
of the workspaces they are not in and the display names (no ids, no emails; at most three) of who would decide, the
workspace's admins or, with none, the org's admins. Counts, projects and members stay hidden.

| Call | Who | Does |
|---|---|---|
| `GET /orgs/{org}/workspace-access` | any org member | `{available:[{workspaceId,name,slug,approvers,request}], mine:[…own requests, newest first], toDecide:[…pending ones for workspaces the caller manages], recentWithdrawals:[…at most 20 of the requester's own receipts, newest withdrawal first]}`; `available` is empty for guests and org admins |
| `POST /workspaces/{ws}/access-requests` | active non-guest org member | `{request, approvers}`. 409 when already a member or an org admin; asking again while one is pending returns it (idempotent); 403 for a guest; 404 outside the org |
| `GET /workspaces/{ws}/access-requests` | workspace admin, org admin | `{requests:[…pending, each with requester {userId,name,email}]}`; 403 for members, 404 for non-members |
| `GET /workspaces/{ws}/access-requests/{id}` | the requester with current access to the organisation | Read-only `{request:{id,workspaceId,status,createdAt,decidedAt}}`. Does not include the approver. A withdrawal recorded by a current Portal returns `status:"withdrawn"`. 404 for a wrong workspace, another person's request, or an absent row; absence alone does not prove withdrawal (older withdrawals may have no receipt). |
| `POST /workspaces/{ws}/access-requests/{id}/decision` `{decision:"approve"\|"deny"}` | workspace admin, org admin | approve adds the person as a workspace `member`; audit `workspace.access_request.decide`; 409 once decided or if the requester left the org |
| `POST /workspaces/{ws}/access-requests/{id}/withdraw` | the requester only | `{withdrawn:true, id}`; removes the pending request from every queue and retains a requester-only receipt for exact reads; audit `workspace.access_request.withdraw`. Anyone else's request (workspace and org admins included; they deny instead), or a wrong workspace in the path, is 404; a decided request is 409 and its outcome stays |

Asking, withdrawing and deciding (here and for projects, below) reach open apps as the content-free `org.tree_changed`: everyone
reads their own lists again, and nobody is told who asked or for what.

A request waits only while an answer is needed. Once the person is in another way (added by hand, an invite, now an admin), it
is no longer in `toDecide` and reads `approved` in their own `mine`; while they are out of the organisation nobody is asked to
decide it. `approvers` names only people who may still decide. Project access requests leave `toDecide` the same way.

A request is audited as `workspace.access_request`. A denied person may ask again, and so may one who withdrew. The
requester's own list (`mine`) never says who decided: `decidedBy` is kept for the audit log only.

## Projects shared between workspaces

Two workspaces of one organisation can take part in one project (added 2026-12-28; `me` answers `capabilities.projectShares: 1`).
The project stays in the workspace that owns it. The other one brings in people it chooses, and only those people open the
project. Taking part gives nothing else of the owning workspace, and the owning side learns nothing of the other workspace but
its name and the people it chose. Each side keeps its own admins: the owning side sets the level and may stop, the side
taking part alone adds, changes and removes its people.

A project is offered to a person, never to a workspace by name, and no answer says which workspaces they look after. They say
yes with a workspace they look after and at least one of its people. Guests cannot offer a project, be offered one or be brought in.
An offer stands while whoever made it could still make it, and is taken back when they leave the organisation.

| Call | Who | Does |
|---|---|---|
| `GET /projects/{p}/shares` | anyone who can open the project | `{shares:[share], canOffer}`: the workspaces taking part. Those who manage the project also get open offers and the ones declined in the last 14 days |
| `POST /projects/{p}/shares` `{userId, role:"member"\|"viewer", note?}` | who manages the project, not a guest | `{share}`. `note` is at most 300 characters. At most 10 at a time for a project |
| `GET /orgs/{org}/project-shares` | any org member | `{offers:[{id,projectName,ownerWorkspaceName,offeredBy,role,note,createdAt,workspaces:[{id,name}]}], takingPart:[share]}`: offers waiting for the caller, with the workspaces they could take part with, and the shares of workspaces they look after |
| `GET /workspaces/{ws}/project-share-people` | who manages the workspace | `{people:[{id,name,email}]}`: who may be brought in |
| `POST /project-shares/{id}/accept` `{workspaceId, people:[{userId, role?}]}` | who it was offered to, managing that workspace | `{share}`. A role is at most the share's |
| `POST /project-shares/{id}/decline` | who it was offered to | The offer is closed. It can be made again |
| `PATCH /project-shares/{id}` `{role}` | who manages the project | Sets the level. Lowering it lowers everyone brought in |
| `PUT /project-shares/{id}/people/{user}` `{role?}` | who manages the workspace taking part | Brings somebody in, or changes what they may do |
| `DELETE /project-shares/{id}/people/{user}` | who manages the workspace taking part, and the person for themselves | Takes them out |
| `DELETE /project-shares/{id}` | either side | Takes back an open offer, or ends the share: everyone brought in loses the project |

A share is `{id, projectId, projectName, ownerWorkspaceName, workspaceName, role, status:"offered"|"active"|"declined", createdAt, decidedAt,
people:[{id,name,email,role}], managesProject, choosesPeople}`, with `offeredBy`, `offeredTo` and `note` for the two sides that decide,
and `workspaceId` only for the side taking part. A share the caller has no part in answers the same `404` as an unknown one.

Somebody who leaves the workspace taking part, or the organisation, leaves the project too, and so does everyone brought in when
that workspace is deleted. A person who is already a member of the project cannot be brought in. In `me`, a project taking part shows under the
workspace that brought the person in with `sharedFrom` (the owning workspace's name); one the person's own workspace shares has
`sharedWith` (names). A project is listed once: whoever can open the owning workspace sees it there only. Project members brought in
carry `fromWorkspace`, and changing or removing one through the project's own member list is `409` (`shared_person`).
What somebody wrote stays in the project after they leave. The project's board uses the columns it has in the owning workspace.

Audit: `project.share_offer`, `project.share_accept`, `project.share_decline`, `project.share_withdraw`, `project.share_level`,
`project.share_end`, and `project.members` for each person brought in or taken out.
Apps learn of a change from `org.tree_changed`, which names nothing. An open offer is also a row of the inbox of whoever it was made to, for
those who ask with `GET /orgs/{org}/notifications?shares=1`: `{kind:"project_share", id, title, body, sender, createdAt}` with the project's
name and the note. It goes when it is answered or taken back.

## Project access requests

Someone removed from a project (they hold a project removal notice, see § Project access review) may ask to be let back
in, or put the notice away. Nobody else learns the project exists: for anyone without that notice every call below
answers the same `404` as an unknown project. The requester is never told who would decide or who decided.

| Call | Who | Does |
|---|---|---|
| `POST /projects/{p}/access-requests` | an active org member removed from the project who still cannot open it | `{request:{id,projectId,status,createdAt,decidedAt}}`; asking again while one is pending answers with it; audit `project.access_request` |
| `GET /projects/{p}/access-requests` | project manager, workspace admin, org admin | `{requests:[…pending, each with requester {userId,name,email}]}` |
| `POST /projects/{p}/access-requests/{id}/decision` `{decision:"approve"\|"deny", role?}` | project manager, workspace admin, org admin | approve adds them back through the member list (as `member` unless `role` is given), which drops their notice; 409 when already decided; audit `project.access_request.decide` |
| `POST /projects/{p}/access-requests/{id}/withdraw` | the requester only | `{withdrawn:true, id}`; 404 for anyone else, 409 once decided |
| `GET /orgs/{org}/project-access-requests` | any org member | `{mine:[…own requests with the projectName their notice gave], toDecide:[…pending in projects they manage]}` |
| `POST /me/access-notices/{id}/dismiss` | the notice's owner only | `{dismissed:true, id}`; puts that notice (and older ones for the same scope) away for this person only, across reloads; `GET /me/access-notices` stops listing it, while the project's `404` keeps its `access_removed` explanation. 404 for anyone else's notice |

`GET /me/access-notices` also gives each notice its own pending `request` to be let back in (project or workspace access request), or `null`.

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
| `GET /orgs/{org}/compute/jobs` | the team's own jobs (latest 200); an empty list for a guest |
| `GET /orgs/{org}/compute/jobs/{id}` | `{job}`: `id, poolId, kind, state (queued, leased, done, failed, cancelled), attempts, maxAttempts, ahead, waiting, result, error, inputHash, cleanedUp, createdAt, startedAt, finishedAt` |
| `POST /orgs/{org}/compute/jobs/{id}/cancel` | the submitter or a team admin; a running job's lease is dropped |

### Direct numeric submission receipts (Prompt 119)

The normal jobs endpoint stays unchanged. The optional read and submit route is
`/orgs/{org}/compute/pools/{pool}/submissions/{id}`, where `id` is a 13-digit decimal Unix time in
milliseconds, a hyphen, and 32 lowercase random hex digits. `PUT` accepts the same numeric
`{kind: "data.summarize", input}` payload as the normal endpoint (no other job kinds in this route).
A new ID is admissible for 10 minutes, with up to two minutes of forward clock skew. Reusing
the same ID, pool, organization, and input as the same user returns the existing receipt without
new admission. A changed scope or input gets `409`.

`GET` is read-only. Responses carry `receiptVersion: 1`, `poolId`, `submissionId`, and `state`:
`unconfirmed` if no receipt can be matched, `expired` past the seven-day receipt window, or
`admitted` with `jobId` and `admittedAt`. Both methods require present pool access and bind the
receipt to the original submitter; responses use `Cache-Control: no-store`. The receipt confirms
admission only, not completion. It contains no input, result, or runner details. Check after a
lost reply instead of retrying automatically. An older Portal returns no receipt protocol, which
is not proof the job was never admitted. The service retains at most 256 receipts per
pool, organization, and submitter, pruning expired rows on a new admission or closure in that scope.

After the retry window but before receipt expiry, an unconfirmed check may include `canClose: true`.
The original submitter may then explicitly
`POST .../submissions/{id}/close`. Portal serializes the close with admission. If the job already
exists, it returns its admission receipt without cancelling it. Otherwise it records
`closed_without_admission` with `closedAt` and no job ID; later submit attempts cannot use the
same ID. A read of the exact submission returns that terminal receipt while retained.
A missing unconfirmed or expired receipt is not itself proof of closure. Closing does not run,
cancel, or free a queue slot, and closure receipts share the same retention and cap.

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
| `POST /orgs/{org}/joint-runs` | requester | `{requestId?, workOrder: {id, requestingWorkspaceId, producingWorkspaceId}, sponsorWorkspaceId, ceilingMicros, estimate?: {model, inputTokens, outputTokens}}`; the same `requestId` and content is a no-op, different content is `409`; new runs require an accepted Portal order for these exact teams; one open run per work order |
| `POST …/{id}/approve` | sponsor | checks that the exact order is still accepted and reserves the ceiling; `403 denied_by_rule` when the sponsor's capacity cannot hold it (nothing reserved); a repeat is a no-op |
| `POST …/{id}/decline` | sponsor | `{decision: "decline", note?}`; final |
| `POST …/{id}/cancel` | requester or sponsor | stops new work; an existing hold stays until reconciled |
| `POST …/{id}/attempts` | producer | `{attemptId, retryOf?, outcome: completed\|failed\|cancelled, model, usage?: {inputTokens, outputTokens}, reference?}`; an attempt id reported again changes nothing |
| `POST …/{id}/reconcile` | requester or sponsor | legacy settlement without a reviewed reference |
| `POST …/{id}/reconcile-reviewed` | requester or sponsor | `{review}` from the visible `settlementReview`; validates that accounting has not changed in the same transaction; stale review is `409` without a settlement |

* **Capacity.** Sponsor approval, Gateway metering and Gateway proxy admission respect both a configured workspace limit and an organization limit. Each pool includes booked Gateway usage, unexpired Gateway estimates, and that month's Joint Run commitments: the hold until reconciliation (even after cancellation), then the amount charged. The capacity view shows the tighter pool. Gateway usage totals report booked requests, not holds or separate Joint Run charges. Uncached `GET /orgs/{org}/gateway` returns `usage.budgetCapacity`: the organization pool and workspace breakdowns only for workspaces the caller can see. Each breakdown separates booked usage, pending estimates, joint reservations and settled joint charges. Workspace availability incorporates the organization limit even without a workspace limit. `usage.remainingMicros` reports organization headroom; booked-only totals and request counts retain their meanings. The proxy checks and records its estimate before contacting the provider. With a finite organization or workspace monthly cap, a model absent from Portal’s pricing table is refused before dispatch or booking (HTTP `403 denied_by_rule`, with `detail.reason: pricing_unavailable`). A known-price estimate is not a guarantee of the actual provider amount; Gateway records complete provider counters as reported, including explicit zero. Incomplete provider usage is booked under the existing estimate policy, not as confirmed usage; reported counters are kept and unknown counters are estimated. Where available, `bookedEstimatedMicros` is a subset of `bookedMicros`, not an extra hold or cost. A provider-accepted stream with no bytes, or a successful buffered response with an empty or unreadable body, stays unconfirmed and retains its estimate. Its `unconfirmedMicros` is part of `pendingMicros`, not booked usage; unlike ordinary in-flight holds it does not time out. Reusing the request key does not redispatch it. The booked estimate billing month uses the same UTC settlement timestamp as the ledger. A null or absent breakdown must not be shown as zero estimates. An organization administrator can use uncached `GET /orgs/{org}/gateway/requests/{id}/usage-review` to inspect one exact unconfirmed hold. It returns the Mini request ID, scope, held amount, and an optional provider request reference, not a usage receipt. Portal versions that support operator release advertise `supportsNoChargeRelease: true` on the review. Missing, malformed or conflicting provider headers are not recorded. The reference is not added to other Gateway views; reading it does not charge, release or retry. For a hold with a recorded provider reference, an organization administrator can use `POST /orgs/{org}/gateway/requests/{id}/usage-release` with `reviewedUpdatedAt`, `heldMicros`, `providerReference`, a separate `case_` evidence reference and `confirmedNoCharge: true`. This is an operator's attestation, not an automated provider verification. The exact original estimate is released once, without booking usage or allowing the original key to redispatch. The uncached `GET` on that route reads the immutable receipt after closure; identical retries by the same operator return it with `changed: false`. This route only releases a no-charge hold. For a positive charge with both exact token counts, an administrator can use `POST /orgs/{org}/gateway/requests/{id}/usage-booking` with the same review and evidence reference fields, `confirmedUsageAndCost: true`, and explicit `costMicros`, `inputTokens`, and `outputTokens`. The original requester’s internal Gateway ledger is updated once in the UTC month of resolution, without contacting or paying a provider. The uncached `GET` on the same route recovers the private receipt. One provider reference cannot book two holds in the same organization/provider kind. A positive booking and a no-charge release cannot both win. Missing usage cannot be recorded as zero by omission.
* **Closing an unresolved review.** A missing release or booking receipt does not rule out a delayed write. Compatible Portals advertise `supportsReviewClosure: true` on the unconfirmed usage review. An organization administrator can explicitly close its exact reviewed version using `POST /orgs/{org}/gateway/requests/{id}/usage-review-closures/{revision}`, where `revision` is the review's `updatedAt`, and the body supplies `heldMicros`, `providerReference`, and `confirmedCloseReview: true`. This advances the revision and records an immutable receipt without clearing the hold, settling the ledger, or resending the original provider request. A release or booking prepared against the closed revision is refused. If the hold was already settled, closure is refused and the original resolution remains available from its own receipt route. Uncached `GET` on the closure route reads the exact private closure receipt; a matching repeated POST by the same operator returns the same receipt with `changed: false`. The receipt contains `requestId`, `reviewedUpdatedAt`, `nextReviewedUpdatedAt`, `heldMicros`, `providerReference`, `closedBy`, `closedAt`, and `resolution: "review_closed_hold_retained"`. Never infer closure from a missing receipt or silently retry the original write.
* **Booked estimate review.** Uncached `GET /orgs/{org}/gateway/requests/{id}/estimate-review` is restricted to organization administrators and only returns an already-booked estimate, not a pending hold or confirmed usage. It returns the exact Mini request and workspace, model and provider type, original UTC settlement timestamp and billing day/month, booked amount and token counts, `usageStatus: "booked_estimate"`, and an optional private `providerReference`. A valid reference is recorded alongside newly booked estimates in the same transaction as the booking; older or unlinked estimates may have no reference. A reference is a locator, not verified usage, and is not included in ordinary logs, run reconciliation, or proxy replies. This read does not change the ledger, contact a provider, or add a correction.
* **Correcting a booked estimate.** When the review advertises `supportsEstimateCorrection: true` and has a recorded provider reference, an organization administrator may use `POST /orgs/{org}/gateway/requests/{id}/estimate-correction` with the exact reviewed `settledAt`, `providerReference`, separate `case_` evidence in `evidenceReference`, and `confirmedUsageAndCost: true`. Provide both `before` and `after` objects, each with explicit `inputTokens`, `outputTokens` and `costMicros`. Zero is valid; missing counts are not. This operator attestation replaces the original request values and adjusts the original requester's org/workspace UTC day/month totals in one transaction, without changing the request count, contacting the provider or issuing a payment. Portal refuses stale or unlinked requests, reused provider evidence already applied to another correction or hold booking, and inconsistencies in the original ledger. The immutable private receipt has the request and attribution, before/after, billing period and operator recording time. The same administrator repeating the exact input gets the same receipt with `changed: false`; the uncached `GET` on that route reads the receipt without making changes.
* **Gaps.** Missing usage or a model without a price books a gap (`usage_unavailable`, `pricing_unavailable`), never an invented charge; a run with gaps cannot be reconciled until they are filled. Cost is gateway list price in micro-USD.
* **Roles.** The sponsor and requester see money (ceiling, estimate with basis, statement, per-attempt cost, events). The producer sees the work, whether it is funded and whether usage was reported, and no amounts.
* **Receipts carry amounts and references only.** Unknown fields (a prompt, a document) are refused by name and never echoed. Every change is in the audit log (`joint_run.*`).
* Table `joint_runs` (migration `p58_joint_runs`); the run is stored as JSON.

The web UI is the *Joint runs* section of `apps/portal`. It does not fall back to legacy reconciliation. A closed run shows `settlementReceipt: {review, by}` to the requester and sponsor, with the frozen statement. The producer sees no amounts or settlement witness.

## Time away

People say on which days they are away, so that nobody waits for them in vain. Each person enters, changes and cancels their own; nobody does it for them, an owner or admin included. **No reason is asked for, kept or shown.** All bodies are camelCase.

| Route | What |
| --- | --- |
| `GET /orgs/{o}/time-away` | `{away, more, earlier, mayEnter}`. `away`: every entry of an active member that is now or ahead, the first to begin first (3,000 at most, then `more` is `true`). `earlier`: the caller's own that are over, the latest first |
| `POST /orgs/{o}/time-away` `{from, until, fromNoon?, untilNoon?, note?, coverId?}` | the caller is away from the first day up to and including the last → `{entry, created}`. The same days, note and cover sent twice answer the entry that is there, with `created: false` |
| `PATCH /orgs/{o}/time-away/{id}` (any of the same) | change one's own while it is not over; `coverId: null` for nobody. Being back sooner is an earlier `until`, yesterday at the earliest |
| `DELETE /orgs/{o}/time-away/{id}` | cancel or remove one's own |
| `POST /orgs/{o}/time-away/{id}/cover` `{answer: seen\|cannot}` | whoever covers has seen it, or cannot: then nobody covers and the person who is away is told |

An entry is `{id, userId, name, from, until, fromNoon, untilNoon, note, cover: {userId, name} | null}`. To the person themselves it also has `coverLeft` (whoever covered is no longer a member) and `coverDeclined` `{userId, name}`; to whoever covers, `coverSeen`, which is `false` again after new days. Nobody else gets these three.

* **Who reads it.** Active members who are not guests. A guest gets `403`, never an empty list, which would say that everybody is there. What is over is only for its person, and is deleted 90 days after its last day.
* **Days** are calendar days (`YYYY-MM-DD`) as their person means them, with no time zone. `fromNoon`: the first day from midday only. `untilNoon`: the last day until midday only. The portal counts a day as over once it has ended everywhere (UTC−12), so an app compares with its reader's own today.
* **What is refused** (`400` with `detail.field`): a day that does not exist, a last day before the first, a last day that is over, a first day more than 31 days back, days more than a year ahead, a note over 280 characters, and a cover who is the person, a guest or no active member. Days that share a half day with another entry of the same person: `409`, `detail` `{code: "time_away_overlap", id, from, until}`.
* **The event** `time_away.changed` goes to everybody on the organisation's stream with `data: {}` and no actor or id, since guests share that stream. Read the list again. The audit log has `time_away.add`, `.change`, `.cancel` and `.cover_declined` with ids, never the days or the note.
* Table `time_away` (migration `time_away`).

In `apps/portal` it is the *Time away* view of People, and one line under a name in the list, on a person's sheet, in a direct conversation and beside whoever is given a task, where one press gives it to whoever covers. Home says when somebody asks the reader to cover. It informs and stops nobody.

## Blocked-job escalation (Prompt 59)

An agreed human path, not a feed and not an approval bypass. A work order names a **primary owner** and an eligible **fallback**. When a pending decision on it passes its deadline, the job is `blocked`, one escalation is routed to the person allowed to act, and the acknowledgement is visible to both teams. Elapsed time is never approval. All bodies are camelCase.

| Route | What |
| --- | --- |
| `GET /orgs/{org}/work-orders/{wo}/escalation-owners` | `{owners:{primary, fallback, primaryAway}}` (people are `{id,name}`) |
| `PUT /orgs/{org}/work-orders/{wo}/escalation-owners` `{requesterWorkspaceId, deciderWorkspaceId, primaryUserId?, fallbackUserId?}` | name the two teams and the owners; the fallback must be a different person. Needs `ManageWorkspace` on the deciding team. Audited |
| `PUT /orgs/{org}/work-orders/{wo}/escalation-owners/away` `{away}` | mark the primary away or back; the primary (while they see the deciding team) or an admin of that team; audited |
| `POST /orgs/{org}/work-orders/{wo}/decisions` `{decisionRef, kind: approval\|acceptance, deadlineAt}` | register a pending decision. Registering the same `decisionRef` again changes nothing |
| `GET /orgs/{org}/blocked-decisions?workOrderId=&routedToMe=` | `{decisions:[decision]}` for the caller's teams, as they are now |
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
| `GET /projects/{p}/review-links` | `{sources:[source], links:[link]}`. `ReadTasks`. Never returns secrets. Each listed link also carries `canUnlink`: whether the caller may unlink it (the rule of `DELETE /review-links/{id}`) |
| `POST /projects/{p}/review-links` `{sourceId, kind?: pull_request\|issue, number, reviewer}` | `WriteTasks`. Reads the item first: nothing is created unless that read succeeds (`502` with `detail.code: "provider_unavailable"`, `404`, or `403 source_no_access`). Creates one task in the board's `review` column (else the first column) assigned to `reviewer` (a user id, required: `400` without one), whose inbox gets the usual `task_assigned` row (none when people assign themselves). The same item again → the existing link with `created: false` |
| `DELETE /review-links/{id}` | unlink. A project manager (`ManageProject`), or the person who made the link while they still have `WriteTasks` on the project; anyone else who can read the project gets `403`, and an unknown id or one in a project the caller cannot read `404`. Removes the link and its mirror; the review task stays as an ordinary task (title, notes, reviewer, column and comments unchanged). Never reads the provider. Later deliveries for the item are `ignored`, and linking it again makes a new review task. → `{unlinked: {id, taskId, projectId}}`. Audited `task.review_unlink` |
| `POST /review-links/{id}/refresh` | `ReadTasks`. Reads the item again and never changes the task. Unreachable → the mirror stays, `state: "stale"`, `lastError` set; `403` → the source becomes `no_access`; a later successful read restores `active`. Disconnected → answered from the stored mirror, without a read |
| `POST /review-hooks/{sourceId}` | provider deliveries, **unauthenticated**: `X-Mini-Signature: sha256=<hex HMAC-SHA256 of the raw body with the source secret>`, `X-Mini-Delivery: <id>`, body `{event: "item.updated", item}` or `{event: "access.revoked"}`, at most 256 KB. → `{outcome}`: `applied`, `duplicate` (that delivery id was already recorded: applied at most once), `older` (its `updatedAt` is not newer than the mirror: nothing changes), `ignored` (item not linked: deliveries never create reviews), `no_access`. Unknown source or bad signature → `401` before anything is recorded; disconnected → `410 source_disconnected` |

A **link** is `{id, taskId, projectId, source: {id, provider, scope, status: active|no_access|disconnected}, item: {kind, number, title, url, state, author, updatedAt}, state: current|stale|no_access|disconnected, lastSyncedAt, lastCheckAt, lastError, mirrored, miniOwned}`. `item` is the mirror: a closed list of provider fields (`mirrored`), read-only in Mini. Anything else in a provider payload (body, comments, attachments, reviewers) is dropped when parsed and never stored, audited or shown. `miniOwned` (`title, assignee, column, notes, due, comments`) is the task's, and only people change it: an item merged or closed upstream is shown, the reviewer still moves the card. `url` is accepted only as http(s).

* **Inbox:** `GET /orgs/{org}/notifications` rows about a task that holds a linked review carry `externalReview` (a link, as above). There is no second feed; the Portal inbox shows the source, a link to open the item, whether Mini is current with the last successful update, and which fields are mirrored.
* **Portal app:** a project's sheet has a Reviews tab (`apps/portal/src/sections/ExternalReviews.tsx`): project managers connect and disconnect a scope (the signing secret is shown once after connecting, then only that it is set), and anyone who can add tasks links a pull request or issue to make a review task for a chosen member. Each linked item the caller may unlink (its `canUnlink`; with an older portal that leaves it out, project managers only) has an Unlink button, which asks first and says the review task stays.
* **Live:** sync, access and disconnect changes write an audit row `task.review_link` (`{workspaceId, projectId, linkId, sourceId, change, state}`, no provider payload), published as the event `task.review_link` on the project's audience, so hosts refresh `tasks`. Unlinking writes `task.review_unlink` (`{workspaceId, projectId, linkId, sourceId, change: "unlinked"}`), published as the event `task.review_unlink` on the same audience.
* **Simulator:** tests put an in-process `ReviewSimulator` on `PortalState::set_review_provider`. A running portal reads from `MINI_PORTAL_REVIEW_SIMULATOR=<loopback http(s) URL>` (`GET {base}/scopes/{scope}/items/{kind}/{number}` → the item, `403` or `404`; GET only, no redirects, 5 s timeout); any other host is refused at start. To serve one locally, run `cargo run -p mini-portal --example review_simulator -- --listen 127.0.0.1:7431 --items items.json` and set `MINI_PORTAL_REVIEW_SIMULATOR=http://127.0.0.1:7431`; it wraps the same `ReviewSimulator`, takes `--items` as a JSON array of `{scope, item}`, and also answers `PUT /scopes/{scope}/items/{kind}/{number}` (put an item) and `PUT /mode {mode: up|down|forbidden}` for local development. With no provider configured, links cannot be made and refresh reads as `stale`.
* **Project move:** sources and links do not travel. A project export lists "External review sources" and "Linked external reviews (links and their mirrored pull requests or issues)" in `excluded`, with their counts; the review task travels as an ordinary task without its link, and a project manager connects the scope again at the destination.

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

* **Manage routes** (status, connect, disconnect, sync): an active member who is not an owner or admin gets `403`. Anyone who is not an active member of the organisation, including a removed or offboarding member, gets the `404` an unknown organisation gets.
* **Read routes** (tree, entry, search): they need only active membership, so an active member never gets `403` from them. Anyone else gets the `404` an unknown organisation gets.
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

* `auth` is `token`, `ssh` or `none`. A successful sync clears `lastError` and `unreachableSince`. `indexedCommit` and `lastSyncAt` are `null` until the first sync succeeds. `indexedCommit` becomes `null` again after a URL or branch change and during a large re-index.
* `lastSyncAt` records the time in milliseconds of the last successful sync that changed the index or recorded commit, cleared a sync failure, or ran in response to `POST /sync` (Sync now). An unchanged scheduled sync leaves this timestamp as it was.
* `lastError.message` is the last line of git's own error output that is not one of git's closing hints, with any `Authorization:` value removed, at most 300 characters.
* `skipped` lists at most 200 files that were not indexed, each with a reason; `skippedTotal` counts them all. `reason` is one of: `outside_layout` (not under `org/` or `workspaces/`), `not_markdown` (not a `.md` file), `too_large` (an entry over 256 KiB, or an `ACCESS` file over 16 KiB), `not_text` (not UTF-8, or holds a NUL) and `bad_path` (not a safe path).
* An `ACCESS` file counts at the root, at `workspaces/` and `workspaces/<w>/projects/`, and in `org/`, any workspace or project folder and any folder below them; anywhere else it is skipped as `outside_layout`. One at `workspaces/` or `workspaces/<w>/projects/` is read as the root's is, with no workspace of its own, so a project name in it needs its workspace (`project:<w>/<p>`).
* `faults` lists each folder with a broken `ACCESS` file once. An `ACCESS` file over 16 KiB, or one that cannot be parsed, is a fault on its folder, which is closed to everyone but organisation owners and portal operators. A broken or oversized `mini-knowledge.json` is a fault on the root (`folder: ""`), and no workspace or project folder is matched while it is broken.
* `unattached` lists the workspace and project folders that matched no workspace or project of the organisation.

The portal fetches every connected repository every five minutes (a git run is killed after 120 seconds). `POST /sync` does it now. A run that is already going is not started twice.

### Reading

All three answers carry a `stamp` with the indexed `commit` and `syncedAt`, the repository's `lastSyncAt`.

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


### Preview a replacement goal for a blocked test dispatch

`POST /work-orders/{id}/fixture-dispatch/re-review/goal-preview` with `{"goalReviewId":"…"}` is a read-only preview for the receiving lead. It applies only to a never-claimed fixture with a stale review and a previous goal reference. The selected review must be newer, currently acknowledged, and from the same portfolio, requesting workspace, receiving workspace and order. The existing pool and fixed numeric fixture must still be eligible and unchanged. The response identifies the prior and selected revisions and reports `previewOnly: true` and `confirmAvailable: true`. No job, goal or receipt changes, and the existing re-review confirmation does not accept a replacement preview. This endpoint does not start work or grant access.


`POST /work-orders/{id}/fixture-dispatch/re-review/goal` accepts `{dispatchId, requestId, reviewBinding, goalReviewId}` from that preview. Portal recomputes the exact current proposal and acknowledgement inside the write transaction. It records an immutable replacement review for the same job and leaves it held. Preview and confirm neither apply the goal nor release a job. The receiving lead can recover the original action at `GET /work-orders/{id}/fixture-dispatch/re-review/receipts/{request}`; other users cannot retrieve the operation. Existing pool-only re-reviews keep the latest acknowledged goal binding and cannot act as a replacement request. A separate release and claim must still pass current review checks.
