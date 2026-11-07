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
| `POST /auth/register` | `{token, user, invite}` (`invite` = the accepted invite result, or null) |
| `POST /auth/login` | `{token, user, device}` |
| `POST /auth/logout`, `DELETE` on workspaces/projects/templates | `{ok: true}` |
| `GET /me` | `{user, orgs:[…]}` (tree as in HOST_API contexts); `GET /me/devices` → `{devices}` |
| `GET /orgs` · `GET/POST/PATCH /orgs/{o}` | `{orgs}` · `{org}` (`{id, slug, name, logoSvg, color, createdAt, createdBy, role}`) |
| `GET /orgs/{o}/members` · `PATCH/DELETE …/members/{u}` · `POST …/offboard` | `{members}` · `{member}` |
| `GET /orgs/{o}/invites` · `POST` · `DELETE …/{id}` | `{invites}` · `{invite, token, url}` · `{invite}` |
| `GET /invites/{token}/preview` (no auth) | `{org, inviter, email, role, message, workspaces, expiresAt, status}` |
| `POST /invites/accept` | `{org, membership, workspaces, installs}` (`installs` = the effective template items) |
| `GET/POST /orgs/{o}/workspaces` · `GET/PATCH /workspaces/{ws}` | `{workspaces}` · `{workspace}` |
| `GET/PUT /workspaces/{ws}/members`, `/projects/{p}/members` | `{members}` |
| `GET/POST /workspaces/{ws}/projects` · `GET/PATCH /projects/{p}` | `{projects}` · `{project}` |
| `POST /packages` | `{package, version, listing}` |
| `GET /packages/{id}` · `…/versions` | `{package, publisher, latestVersion, isPublisher}` · `{versions}` |
| `POST /packages/{id}/versions/{v}/listings`, `…/listings/{id}/decide`, `…/withdraw` | `{listing}` |
| `GET /catalog` | `{context:{org, workspace, project}, items}` |
| `GET /listings/pending`, `GET /orgs/{o}/listings` | `{listings}` |
| `GET/POST /orgs/{o}/templates` · `PUT /templates/{id}` | `{templates}` · `{template}` |
| `GET /orgs/{o}/templates/effective` | `{orgId, workspaceId, items}` |
| `GET /orgs/{o}/policies` · `PUT …/{area}` · `POST …/{area}/publish` | `{policies:[{area, published, draft}]}` · `{policy}` |
| `GET /orgs/{o}/audit` | `{audit}` |
| `GET /orgs/{o}/devices` · `POST …/approve` · `…/revoke` | `{devices}` · `{device}` |
| `GET/POST /orgs/{o}/agent-requests` · `GET /agent-requests/{id}` · `POST …/decide` | `{requests}` · `{request}` |
| `GET /orgs/{o}/overview` | `{orgId, members:{total, active, offboarding, byRole}, invited, devices:{total, byStatus}, pendingApprovals:{listings, agentRequests, total}, listings, activity:[{day, count}]}` |
| `GET /workspaces/{ws}/board` · `GET /projects/{p}/board` | `{board, tasks, people, can}` (§ Team board) |
| `PUT /workspaces/{ws}/board` · `PUT /projects/{p}/board` | `{board}` |
| `POST /workspaces/{ws}/tasks` · `POST /projects/{p}/tasks` · `PATCH /tasks/{id}` · `POST /tasks/{id}/move` | `{task}` |
| `GET /tasks/{id}` | `{task, comments}` |
| `DELETE /tasks/{id}` | `{ok: true}` |
| `GET /tasks/{id}/comments` · `POST /tasks/{id}/comments` | `{comments}` · `{comment}` |
| `GET /orgs/{o}/tasks` | `{tasks}` |
| `GET /admin/orgs` · `GET /admin/stats` | `{orgs}` · counts object |

The invite `token` and `url` are returned **once**, by `POST /orgs/{o}/invites`; later reads (`GET …/invites`) never include them.

Not implemented (so clients must not offer them): any endpoint for **org join settings** (open join, domain allow-list, default role) and for **single sign-on** (SAML/OIDC). The Portal app shows join-by-invitation and "Single sign-on: Not configured" as read-only text. First-time sign-up without an invite is `POST /auth/register` without `inviteToken` (open on a self-serve portal, refused when `MINI_PORTAL_CLOSED=1`; the first user becomes the operator).

## Data model

```
users(id, email UNIQUE, name, password_hash, is_operator, created_at)
tokens(id, user_id, token_hash UNIQUE, device_id NULL, kind: session|device, created_at, expires_at, last_used_at)
devices(id, user_id, name, os, mini_version, status: pending|approved|revoked, created_at, last_seen_at)
orgs(id, slug UNIQUE, name, logo_svg NULL, color NULL, created_at, created_by)
org_members(org_id, user_id, role, status: active|offboarding|removed, joined_at, PRIMARY KEY(org_id,user_id))
workspaces(id, org_id, slug, name, created_at, created_by, UNIQUE(org_id, slug))
workspace_members(workspace_id, user_id, role, PRIMARY KEY(workspace_id,user_id))
projects(id, workspace_id, slug, name, created_at, created_by, UNIQUE(workspace_id, slug))
project_members(project_id, user_id, role, PRIMARY KEY(project_id,user_id))
invites(id, org_id, email, role, workspace_ids_json, token_hash, message NULL, created_by, created_at, expires_at, accepted_at NULL, revoked_at NULL)
packages(id (app id), name, description, category, icon_svg NULL, publisher_user_id, publisher_org_id NULL, created_at)
package_versions(package_id, version, manifest_json, sha256, size, blob_key, scan_json, created_by, created_at, PRIMARY KEY(package_id, version))
listings(id, package_id, version, scope_kind: user|project|workspace|org|public, scope_id NULL, availability: available|required,
         status: pending|approved|rejected|blocked|withdrawn, requested_by, requested_at, decided_by NULL, decided_at NULL, note NULL)
templates(id, org_id, scope_kind: org|workspace, scope_id, name, items_json [{packageId, version?, required}], updated_by, updated_at)
policies(id, org_id, area: agent|browser|data|models|devices, version, json, published_by, published_at, is_draft)
agent_requests(id, org_id, user_id, summary, detail_json, risk, status, routed_to_role, decided_by, decided_at, note, created_at, expires_at)
audit(id, org_id NULL, actor_user_id NULL, actor_kind: user|agent|system, action, target_kind, target_id, detail_json, at)
task_boards(id, scope_key UNIQUE (workspace id, or project id for a project board), org_id, workspace_id, project_id NULL, columns_json, created_at, updated_at)
tasks(id, board_id, org_id, workspace_id, project_id NULL, title, notes, column_id, position, assignee_kind NULL: user|agent, assignee_id NULL (user id, or the agent's name),
      due NULL (YYYY-MM-DD), labels_json, created_by, via NULL, created_at, updated_at, updated_by)
task_comments(id, task_id, author_id, via NULL, body, created_at)
```

## Scan

On upload: verify zip structure, manifest schema, path safety, size limits, sha256; flag native code, wide `net.fetch` hosts (`*`), sensitive capabilities (`host.fs` rw, `host.process`, `vault`, `portal.api`). `scan_json = {ok, findings:[{level: info|warn|block, code, message}]}`. `block` findings refuse the upload.

## Endpoints

Auth and me
* `POST /auth/register {email, name, password, inviteToken?}` → `{token, user}` (first user becomes operator)
* `POST /auth/login {email, password, device?:{name, os, miniVersion}}` → `{token, user, device}`
* `POST /auth/logout`, `GET /me` → `{user, orgs:[{id,name,role, workspaces:[{id,name,role, projects:[…]}]}]}`
* `GET /me/devices`

Organisations
* `GET /orgs` (mine), `POST /orgs {name, slug}` (operator or anyone on a self-serve portal; creator = owner; applies default template), `GET/PATCH /orgs/{org}`
* `GET /orgs/{org}/members?q=&role=`, `PATCH /orgs/{org}/members/{user} {role}`, `POST /orgs/{org}/members/{user}/offboard {transferTo, at?}`, `DELETE /orgs/{org}/members/{user}`
* `GET/POST /orgs/{org}/invites`, `DELETE /orgs/{org}/invites/{id}`; `POST /invites/accept {token}` (logged in) → membership + workspace memberships + template installs list
* `GET /invites/{token}/preview` (no auth) → org name, inviter, role, expiry (PM1 step 1)

Workspaces and projects
* `GET/POST /orgs/{org}/workspaces`, `GET/PATCH/DELETE /workspaces/{ws}`, `GET/PUT /workspaces/{ws}/members`
* `GET/POST /workspaces/{ws}/projects`, `GET/PATCH/DELETE /projects/{p}`, `GET/PUT /projects/{p}/members`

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
* `GET /orgs/{org}/audit?actor=&action=&since=&limit=`
* `GET /orgs/{org}/devices`, `POST /orgs/{org}/devices/{id}/approve|revoke`. Device status is enforced on every request (see "Device approval" below).
* `POST /orgs/{org}/agent-requests` (from a member's host when policy routes to admins), `GET /orgs/{org}/agent-requests?status=`, `POST /agent-requests/{id}/decide`
* `GET /orgs/{org}/overview` → counts for PA1 (members, invited, devices, pending approvals, listings by status, activity per day)

Operator
* `GET /admin/orgs`, `GET /admin/stats`, `GET /listings/pending?scope=public`
* `POST /admin/packages/{id}/versions/{v}/block {note?}` / `…/unblock` → `{version}` (`blockedAt` set or null). The one way to block a version in every scope at once: it disappears from all catalogs, every download (publisher included) gets `403`, and it cannot be listed again until unblocked. Audit rows `package.block` / `package.unblock`.

## Team board

Shared tasks for a workspace, or for one project of it (the `dev.mini.teamboard` app). A board exists for every workspace and project; its row is created with the default columns **To do, Doing, Review, Done** (ids `todo`, `doing`, `review`, `done`) on the first write, and a board nobody has written to is returned with those columns and no tasks. Deleting a workspace or project deletes its board, tasks and comments.

| permission | who |
| --- | --- |
| read board, tasks, comments (`GET`) | anyone who can see the workspace or project, **guests included** |
| create, edit, move, comment | org members who are not guests and can see the workspace or project (`403` for guests, `404` when the caller cannot see the workspace or project at all) |
| delete a task | the task's creator, or a workspace admin (org owners and admins count); never a guest |
| change columns | workspace admin for a workspace board; project manager or workspace admin for a project board |
| assignee | an active org member who can create tasks on that board, or an agent (any name, 1–60 characters) |

Endpoints (base `/portal/v1`, `Authorization: Bearer`):

* `GET /workspaces/{ws}/board` · `GET /projects/{p}/board` → `{board, tasks, people, can}`. Query filters: `assignee` (`me`, `unassigned`, `agents`, `user:<id>`, `agent:<name>`), `column` (column id), `label`, `q` (words in title or notes). `board` is `{id, orgId, workspace:{id,name}, project:{id,name}|null, workspaceId, projectId, columns:[{id,name}], createdAt, updatedAt}`; `tasks` are ordered by column, then `order`; `people` is `[{id, name, email, role}]`, the people tasks can be assigned to; `can` is `{write, delete, columns}` for the caller (`delete` means "may delete any task", i.e. workspace admin; the creator may always delete their own when `write`).
* `PUT /workspaces/{ws}/board` · `PUT /projects/{p}/board` `{columns:[{id?, name}]}` → `{board}`. 1–8 columns, names 1–40 characters and unique; a column with an `id` keeps its tasks (rename or reorder), one without gets a new id. Removing a column that still has tasks is `409 conflict`.
* `POST /workspaces/{ws}/tasks` · `POST /projects/{p}/tasks` `{title, notes?, column?, assignee?, due?, labels?, via?}` → `{task}`. The task goes to the end of `column` (default: the first column).
* `GET /tasks/{id}` → `{task, comments}`.
* `PATCH /tasks/{id}` `{title?, notes?, column?, index?, assignee?, due?, labels?}` → `{task}`. An absent key is left alone; `assignee: null` and `due: null` clear them; `column` and `index` move the task (default: end of the column).
* `POST /tasks/{id}/move` `{column, index?}` → `{task}`. `index` is the position inside the target column (clamped); the columns it touches are renumbered 0..n.
* `DELETE /tasks/{id}` → `{ok: true}`.
* `GET /tasks/{id}/comments` → `{comments}`; `POST /tasks/{id}/comments` `{body, via?}` (1–4000 characters) → `{comment}`.
* `GET /orgs/{o}/tasks?assignee=&column=&label=&q=` → `{tasks}`: tasks across every board in the org that the caller can read (the "My tasks" view); each task also has `scope:{workspace:{id,name}, project:{id,name}|null}`, `columnName` and `done` (it sits in its board's last column).

A task is `{id, boardId, orgId, workspaceId, projectId, title (1–200), notes (≤ 10 000), column, order, assignee, due, labels, createdBy:{id,name}, via, createdAt, updatedAt, commentCount}`. `assignee` is `{kind:"user", id, name, email}`, `{kind:"agent", name}` or `null`; in requests it is `{kind:"user", id}` or `{kind:"agent", name}`. `due` is a real calendar date `YYYY-MM-DD`; `labels` are up to 8 distinct (case-insensitive) strings of 1–24 characters. `via` is the name of an agent that acted for the person (an agent that creates a task or comment through the person's connection says so); it is shown on the task and recorded in the audit detail, and the actor stays the person.

Audit (`GET /orgs/{o}/audit`): `task.create`, `task.update` (`detail.fields` lists what changed), `task.move` (`detail.from`/`to` are column names; also written for a reorder inside a column), `task.delete`, `task.comment` (target kind `task`) and `board.columns` (target kind `board`). A request that changes nothing writes no row.

Not implemented: attachments, task history beyond the audit, per-person notifications, and moving a task between boards.

## Device approval

A token created by `POST /auth/login` with a `device` is bound to that device. With the devices policy `requireApproval` published, a new device starts `pending`. Enforcement is in authentication, on every request:

| device status | what its token can do |
| --- | --- |
| `approved` | everything its user can |
| `pending` | only `GET /me`, `GET /me/devices` and `POST /auth/logout`. Anything else: `403` `{error: {code: "forbidden", detail: {code: "device_pending", reason: "device_pending", deviceId}}}` |
| `revoked` | `401 unauthenticated` (revoking also deletes the device's tokens) |

An administrator approving the device (`POST /orgs/{org}/devices/{id}/approve`) unlocks tokens it already holds, with no new sign-in. A pending device cannot approve devices, its own included. Tokens without a device (plain `session` tokens, as the Portal web app uses) are not device-bound and are not affected.

## Extensions implemented beyond v1 spec

* Policy area `publishing`: `{approverCanApproveOrg: bool, publishRequires: "member"|"developer"}`; policy area `devices`: `{requireApproval: bool}` (new devices start `pending`).
* `POST /packages/{id}/versions/{v}/listings {scopeKind, scopeId?, availability?}` — list an existing version in another scope (publisher only).
* `GET /agent-requests/{id}` — requester or deciders (hosts poll it). `GET /health` — open.
* Env `MINI_PORTAL_CLOSED=1` disables self-service registration and org creation (invites only).
* Extra columns: `package_versions.blocked_at`, `package_versions.blocked_by` (operator-wide block), `org_members.offboard_at`, `org_members.transfer_to`, `invites.accepted_by`, `packages.updated_at`, `listings.org_id` (owning org for queues and counts).
* `require` returns `not_found` (not `forbidden`) when the caller cannot see the org/workspace/project at all.

## Seeding (`--seed-demo`)

Creates operator `admin@acme.test` (password printed once), org **Acme** with workspaces *Engineering* (projects *Mini 1.4*, *Parity*) and *Support*, members with each role, nine Team board tasks for Engineering / Mini 1.4 (created as the people involved through the task service; written only while that project has no board, so a re-run never brings back deleted tasks), an org template (Team board and Agent required; Notes, Terminal, Editor and Browser suggested), and publishes every first-party package from the embedded `packages/` set to the public catalog, all through the same code paths as the API (no fixtures written straight into tables). Demo accounts (`admin`, `priya`, `sara`, `rahul`, `lena`, `vinny` `@acme.test`) and their passwords are printed once on first seed; a second run leaves existing accounts unchanged.
