# Host API (v1)

Base: `http://127.0.0.1:{port}`. JSON in/out. Auth: `Authorization: Bearer <token>` (shell, app, agent-run, external-agent or CLI token). Errors as in CONTRACT.md § 8. Times are unix milliseconds. Ids are prefixed strings (`ws_`, `app_`, `req_` …).

Who may call: **S** shell token, **A** app token (own app only), **X** external agent token, **C** CLI token. Most management endpoints are S/C only. The CLI token with header `x-mini-as-agent: <name>` acts as `Actor::External {agentId: "cli", name}` (`mini call --as-agent`).

## Status and context

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/status` | any | `{version, api, role, profile, uptimeMs, capabilities:[id], capabilityAvailability:{[id]:{available, reason?}}, portals:[{id,url,status}]}` |
| GET | `/api/v1/contexts` | S C | Tree: `{ local: [{id,name,folder?}], accounts: [{id, portalUrl, user:{id,email,name}, orgs:[{id,name,role, workspaces:[{id,name,role, projects:[{id,name,role}]}]}]}], active: Context }` |
| PUT | `/api/v1/contexts/active` | S | Body `Context` `{ account?: string, org?: string, workspace: string, project?: string }`; emits `context.changed` |
| POST | `/api/v1/local/workspaces` | S | `{name, folder?}` → workspace |
| PATCH/DELETE | `/api/v1/local/workspaces/{id}` | S | rename / set folder / delete |

Local workspace ids look like `local:ws_…`; portal ones `acct_…/ws_…`.

`capabilityAvailability` reports support in the current host runtime, independently of the calling app's grant. For example, a headless `server` reports `host.webview` as `{available:false, reason:"headless"}`, while a desktop host reports it available. A `mobile` host reports `host.pty`, `host.process` and `engine.chromium` as unavailable with `reason:"desktop_only"`. Apps can inspect this map with `mini.capabilities()` or call `mini.hasCapability(id)`; a positive result does not grant the app permission to use that capability.

## Accounts (portal connections)

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/accounts` | S | Connected portals |
| POST | `/api/v1/accounts` | S | Returns the account `{id, portalUrl, user, status, createdAt, updatedAt}`; stores the portal token in the vault. Body: `{portalUrl, email, password}` signs in; `{…, inviteToken, name}` registers (or, if the email exists, signs in) and accepts the invite; `{…, register: true, name?}` first-time sign-up with no invite (works only on a self-serve portal, or for the first operator of a new one; a closed portal refuses). |
| POST | `/api/v1/accounts/{id}/refresh` | S | Re-fetch the portal `/me`; returns the account's tree entry (as in `/contexts`) |
| DELETE | `/api/v1/accounts/{id}` | S | Sign out / leave this Mac (removes cached org data and org-scoped installs) |
| ANY | `/api/v1/portal/{accountId}/{*path}` | S, A with `portal.api` | Proxy to `{portalUrl}/portal/v1/{path}` with the account's portal token |

## Apps, catalog, packages

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/apps?context=current` | S C X | Installed apps visible in a context: `[{id, version, name, icon, manifest, scope, enabled, required, source}]` |
| GET | `/api/v1/apps/{id}/org-config?context=current` | S C, A (own) | The organization's settings for the app (`orgSettings` in its manifest, PORTAL_API "App configuration") for the context: `{values, sources, level, stale}`; cached for offline use, `{values: {}}` outside an org. An app reads only its own (DOC7). The Dashboard's team layout is one of these |
| GET | `/api/v1/apps/{id}` | S C | One app + grants + settings + storage usage |
| GET | `/api/v1/catalog?context=current&q=` | S | Listings visible in the context (local bundled catalog + each portal): `[{packageId, version, name, publisher, description, icon, category, scopeKind, scopeId, availability: available|required, sha256, manifest, installed, installedVersion, updateAvailable, suggested, source: "local"|"portal:<acct>"}]`. `publisher` is the display-name **string** (portal entries are flattened from `{id, name}`). Local entries are `scopeKind: "public"`, `availability: "available"`. `suggested` is true for packages in the workspace's template suggestions |
| POST | `/api/v1/apps/install` | S C | `{source: {kind:"catalog", from:"local"|"<acct>", packageId, version?} | {kind:"file", path}, scope: {kind:"user"|"workspace"|"project", id?}}` → `{status:"installed", app}` or `{status:"review", review}` when permissions need confirmation (also emits `install.review {review}`). `source` may also be `{kind:"bytes", base64}`; `scope.kind` is `user`, `workspace`, `project` or `org` (`public` is refused; ids default to the active context). `review`: `{id, appId, name, version, publisher (display-name string), description, category, sha256, scope, source, capabilities:[{id, reason, constraints, label, autoGranted, perUse}], expiresAt, replaces?, warning?}` (valid 1 h). `perUse: true` (vault): accepting it only lets the app ask; each use raises a request. A package whose id is already installed from another publisher or source (the bundled and portal catalogs count as one source for the same publisher) is refused with `conflict` `detail {reason:"app_id_taken", existing}` unless the body says `replace: true`; then it always gets a review with `replaces` and a `warning`, and confirming it uninstalls the old app with all its data (kv, settings, grants, tokens). A package declaring an action id another installed app declares is refused (`conflict`, `detail.reason: "action_id_taken"`). A corrupt archive (a size or checksum that lies) is `invalid_input` |
| POST | `/api/v1/apps/install/confirm` | S C | `{reviewId, grants:[capabilityIds accepted]}` → `{status:"installed", app}`. C is the person at the terminal (`mini app install` asks y/N, or `--yes`) |
| GET | `/api/v1/catalog/{id}/listing/{file}` | none | A screenshot from a package's `listing/screenshots/` (png or webp only; `nosniff`). No token: an `<img>` sends none. Catalogue entries carry `kind`, `extends`, `summary`, `keywords`, `screenshots:[{file, alt, surface, url}]`, `whatsNew`, `installedVersion`, `permissionsAdded:[{id, label, reason, change: new\|wider}]`, `updatePolicy`, `pinned`, `updateError`. A package's `listing/` (at most 6 screenshots, 2 MB each, png/webp, alt text for each, `listing.json` for summary and keywords) is checked at install by `listing::check` (the same rules as `tools/listing.mjs`, `sdk/js/contract/listing.cases.json`) |
| GET | `/api/v1/updates?context=current` | S C | `{updates:[{appId, name, kind, installedVersion, version, source, permissionsAdded, whatsNew, policy:{value, source, locked}, pinned, error, firstSeenAt}], probation:[{appId, version}], checkedAt}`: the updates on offer (an org pin limits the version; policy `off` still lists them, the shell hides the icon) |
| POST | `/api/v1/apps/{id}/update` | S C | `{version?, scope?}` → `{status:"updated", app}`, or `{status:"review", review}` when the new version adds permissions (the review has `update:{from, to, added:[{id, change}], via}`; nothing installs until `install/confirm`; also emits `install.review`). Org `apps.autoUpdate: off` is `denied_by_rule`; a version other than the org pin is `denied_by_rule`; nothing newer is `conflict` `detail.reason: "no_update"`; a version that fails the start check is `conflict` `detail.reason: "update_failed"` and the old version stays |
| GET · PUT | `/api/v1/apps/{id}/update-policy` | S C · S | `{value: click\|auto-safe\|off, source: person\|org\|default, locked}`. `click` is the default; `auto-safe` installs 12 h after the update was first seen and only when it adds no permission (never an engine or pack, never a version that failed before). PUT is refused (`denied_by_rule`) while the org's `apps.autoUpdate` is not `person` |
| POST | `/api/v1/apps/{id}/started` | S | `{ok, error?}`: the shell reports that a just-updated app's UI said hello (`ok: true`, the old files are removed) or failed (`ok: false`, the old version and its grants are restored: `{rolledBack, version}`). Without a pending update it answers `{probation: false}` and changes nothing. `GET /apps/{id}` also returns `kind`, `listing`, `updatePolicy`, `updateHistory:[{at, from, to, via: click\|auto\|review, result: updated\|failed\|rolled-back, added, error?}]` and `updateError` |
| DELETE | `/api/v1/apps/{id}?scope=&purge=` | S C | Uninstall → `{removed, scope, purged}`. `scope` is `kind` or `kind:id` (`user`, `workspace:local:ws_1`, `project:p_12`, `org:acme`), the same form `mini app publish --scope` is meant to take (that CLI command is not implemented yet); default: the app's existing install. `purge=1` (or `keepData=0`/`false`) also deletes the app's stored data and settings; otherwise data is kept until the app is installed again or purged (there is no 30-day expiry). The shell client sends `purge=1` to delete data |
| POST | `/api/v1/apps/{id}/enable` · `/disable` | S | Toggle |
| GET/PUT | `/api/v1/apps/{id}/settings` | S, A (own) | Settings object validated against manifest settings. `secret` settings read back as `{set: bool}`. Workers read the saved values (secrets unmasked) as `ctx.settings`: stored values merged over manifest defaults (`HostEnv::app_settings`) |
| POST | `/api/v1/apps/{id}/stop` | S | End what the app is doing without turning it off: cancels its running worker calls, hangs up the terminals it owns, fails UI-handled invocations waiting on its views (`conflict`), revokes its app and agent-run tokens (open views fetch new ones when they reload) and clears its island. Emits `island` (`rest`) and `apps.changed` (`change: "stopped"`), logs `app.stopped`. → `{id, stopped:{workerCalls, terminals, uiInvocations, tokens}}` (F5) |
| POST | `/api/v1/apps/{id}/token` | S | Mint an app token for an iframe instance: body `{instance?}` → `{token, expiresAt}` (valid while the shell runs; revoked on uninstall/disable) |
| GET | `/api/v1/apps/{id}/icon` | any | SVG |
| GET | `/apps/{id}/{version}/{*path}` | any | Serves unpacked package files (ui/…), CSP: `default-src 'self' 'unsafe-inline' data: blob:; connect-src http://127.0.0.1:{port} ws://127.0.0.1:{port}` + manifest `net.fetch` hosts; apps that declare `host.webview` also get `frame-src http: https:` (the Browser's iframe fallback frames arbitrary sites); always `sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads` (opaque origin even when opened outside the shell) |
| POST | `/api/v1/packages/publish` | S C, A with `portal.api` | `{path or pkg (base64), account?, scope:{kind, id?}, availability?}` → forwards to portal publish (L4, UF8). `scope.kind` is `personal` (alias of `user`), `user`, `project`, `workspace`, `org` or `public`; `scope.id` is the id shown in the contexts tree (`org.id`, `workspace.id`, `project.id`; an `acct_…/` prefix is stripped) and is required for project/workspace/org. `account` defaults to the active context's account |. An app token needs the `portal.api` grant, and its `path` must name a `.minipkg` file (the host reads it from disk)
| POST | `/api/v1/dev/link` | S C | Dev mode: link an app folder for hot reload (`mini app dev`) |

## Views and layout

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/layout?workspace=` | S | `{panes:[{id, appId, viewId, slot, size}], dock?, sidebarPanel?, mode:"1"|"2"|"3"}` |
| PUT | `/api/v1/layout?workspace=` | S | Save layout |
| POST | `/api/v1/views/open` | S A X C | `{appId, viewId, slot?, params?}` → emits `view.open` to the shell and returns its payload. `appId: "core"` opens one of Mini's own pages: `viewId` is `settings`, `library`, `requests`, `activity`, `onboarding`, `map` or `vault` (optionally with a sub-route, `settings/models`); no slot or grant. Any other app must be installed and enabled in the context; `slot: "window"` (pop-out) is always allowed. An app token opening another app's view needs `shell.views` |
| POST | `/api/v1/cap/shell.views/openHere` | A | `{appId, viewId, expectedContext}` requests an exact pane in the caller's current context. Cross-app opens still require an explicit grant. Rejects context mismatch or missing/disabled app or pane. The shell-only `view.open.here` is ignored if the active context or installed package has since changed; never switches context or falls back to another pane. A successful reply means the request was emitted, not that a window opened. |
| GET | `/api/v1/sessions?context=current` | S C A | Running sessions of the enabled apps visible in the context, oldest first: `[{appId, id, title, status:"running", startedAt, kind:"terminal", cwd}]`. These are the PTYs spawned through `host.pty` (`title` is `shell · folder`) plus the rows an app published with `notify/sessions` (`kind:"session"`, `status` `running`\|`background`\|`idle`, optional `viewId`/`params`; CONTRACT § 3.11); an app with `actions.invoke` or `activity.read` gets the same list without `cwd`; the shell lists them under Sessions in the sidebar and refreshes on `sessions.changed` (F4) |

## Skills

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/skills?context=current` | S, A with `actions.invoke` | CONTRACT § 3.9: `{skills: [{id, name, description, source, bytes, shadowed, version?}]}`; sources are `profile`, `app:<appId>` and, for a context in a connected org, `team:<orgId>` (ids `team:<orgId>:<name>` for the org's own, `team:<orgId>:workspace:<id>:<name>` / `team:<orgId>:project:<id>:<name>` for those published to the context's workspace or project; `version` = the portal's integer version, `scope` = `org`/`workspace`/`project`, `scopeId` for the last two) |
| GET | `/api/v1/skills/read?id=` | S, A with `actions.invoke` | One skill with `body` |

## Actions, grants, rules, requests, activity

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/actions?context=current` | S C X A | Invocable actions: `[{id, appId, title, description, input, output, sideEffect, handler, preview?}]` (`preview` only when the manifest declares a valid one, CONTRACT § 3 "Action previews"). Tools of the MCP servers the person started appear as `mcp.<server>.<tool>` with `appId: "mcp"` (CONTRACT § 3.10) |
| POST | `/api/v1/actions/invoke` | S C X A | See CONTRACT.md § 4 (context, input and approval rules for non-person callers). Optional `mode: "read"\|"ask"\|"full"` for agent and external actors is a downgrade only: the stricter of `mode` and the core `agent.mode` applies (read < ask < full); rules still win. `actions.invoke/invoke` takes the same field. Optional `claim` (one line, at most 300 characters; kept as `detail.claim` on an external actor's request only) and `stain {from: string[], to?, washed?}` (1 to 8 lower-case hosts; optional `washed {count, of}` (1 <= count <= of <= 64; taken only from an agent running a task, dropped from any other caller): how many of its marked values the person washed earlier in the run, which the card's note adds in words ("(you washed 2 of its 3 marked values earlier in this run)") and which never changes the offers; optional `vouched {count, of}` the same way for values vouched for on this step (`washed.count + vouched.count <= of`), updated with `washed` while the request waits by the capability op `actions.invoke/vouched {request, washed?, vouched?}` (null clears one, one left out stays) → `{request, note}` (the run that asked only; `request.updated` follows); the capability op `actions.invoke/own {request, value}` → `{own: boolean}` beside it says whether an address the run's own waiting stained request carries in its input is the person's own (a signed-in account's address, never an organization's domain; an address the input does not carry is `false`; it changes and logs nothing), and kept after the person's allow-once as a one-day `vouch` ledger line that covers nothing; anything else is `invalid_input`; a stained call always asks and only `allow_once` or `deny` decide it; with the Stain lab on, the host also stains an agent's or a guest's `external` call whose input carries an address the same run read in web content through the host, marking `detail.stain.foundBy: "host"`, a field no caller may send) |
| POST | `/api/v1/actions/ui-result` | S, A (own) | `{invocation, output? , error?}` completes a `handler: "ui"` invocation |
| GET | `/api/v1/grants?app=` | S | Grants |
| DELETE | `/api/v1/grants/{id}` | S | Revoke |
| GET/POST | `/api/v1/rules` | S | List/create rules. `POST` takes `{actorKind, actionPattern, where?, decision, scope?, expiresAt?}`; `expiresAt` must be in the future. The rule is `source: "local"` with `createdFrom: {via: "settings"}`; `kind`, `risk` and `constraints` are never set here (a line with a pay cap is made with `POST /api/v1/trust/lines`) |
| PATCH/DELETE | `/api/v1/rules/{id}` | S | Edit/remove (org rules refuse) |
| GET | `/api/v1/requests?status=pending` | S, A (`activity.read`) | Inbox (A3). An app with `activity.read` (the Dashboard's "Needs you") gets summaries only (`id, kind, summary, risk, status, createdAt, expiresAt, actor.kind, action`), never inputs; deciding stays with the person |
| GET | `/api/v1/requests/{id}` | S, requester | One request |
| GET | `/api/v1/requests/{id}/wait?timeoutMs=` | requester | Long-poll until decided/expired |
| POST | `/api/v1/requests/{id}/decide` | S | `{decision:"allow_once"|"allow_task"|"allow_task_site"|"allow_task_where"|"allow_always"|"answer"|"deny", limits?, note?, answer?, via?}`. `via` (`"menubar"`, `"island"`, `"phone"`, `"lock"` or `"dashboard"`; anything else is refused with `unknown_surface`) records that the person decided from the menu bar popover, the notch island, a paired phone, its lock screen or the Dashboard; it is kept as `detail.decidedVia` and absent for a decision made in the main window. A decision with a `via` may only be `allow_once`, `deny` or `answer`: a task or lasting yes is refused with `once_only_here` (TRUST-SPEC safety rule 7), and `allow_once` from the Dashboard is refused with `needs_full_card` at medium or high risk. A paired phone's `decide_request` command is recorded as `phone` (or `lock` when the command says `via: "lock"`). `allow_task_site` (action requests whose where is a site, CONTRACT § 4) allows the action for the rest of the task on that host; `allow_task_where` does the same for the request's `detail.bind` (a site, a folder and what is inside it, or one recipient) and is refused with `no_place_to_bind` without a task or a bind. Task yeses end with the task, at `limits.expiresInMs`, or 8 hours after they were given, whichever is first; they are refused at high risk and for pay and install (`task_yes_not_offered`), and an unbound `allow_task` is refused for send, delete and share (`task_yes_needs_place`). `answer {choiceId?, text?, done?}` (question requests only, § 4) stores the person's answer at `detail.answer`. `limits` is `{expiresInMs?: number, where?: "site"|"any", whereValue?: string}`: it is stored on the request, but only narrows the result of `allow_always` and a task yes's end, and is ignored for `deny`. `allow_always` is refused with `lasting_needs_ledger` for send, pay, delete, share and install and at high effective risk; the rule or grant it makes always ends (`expiresInMs` clamped to 90 days at low risk and 30 at medium, the longest by default); `where: "site"` binds a rule to the request's own place, and `whereValue` to that place or a parent folder or domain (`where_not_a_parent` otherwise). The rule records `createdFrom {requestId, via}` and `kind`. An org admin's decision decides the one request and makes no rule. `allow_task` without a task behaves as `allow_once`. `allow_always` creates a rule for agentic actors and a grant for an app's own capability request. A refusal is `invalid_input` (or `forbidden`) with the reason in `detail.reason`; the shell narrows the card to the offers it leaves. For an `agent_connect` request only `allow_once` connects (the card's Connect); `allow_always` from an older shell connects and makes nothing lasting; any other allow is refused with `connect_once`; `deny` sets the agent to `denied`, and its connect poll then fails with `request_denied` |
| GET | `/api/v1/activity?actor=&app=&q=&since=&before=&limit=` | S, A with `activity.read`, X (own rows) | Activity log (A5). An external-agent token (X) gets only the rows written by that agent: the actor filter is forced; `app`, `q`, `since`, `before`, `limit` still apply |
| GET | `/api/v1/activity/stats?weeks=20` | S | `{weeks, days:[{day, date, count, byActor}], totals:{actions, allowed, denied, runs, all}, byActor}`; `weeks` is 1–104; `totals` counts the same window as `days` (`all` = events in the window) |

## Trust (TRUST-SPEC, `crates/mini-host/src/trust.rs`, `leash.rs`)

The ledger's read model and the person's acts on it. Every endpoint here is shell only (S): an app or external agent token gets `forbidden`. The exact contract is docs/design/mini-vision/TRUST-HOST.md.

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/trust?include=blocks` | S | `{lines: TrustLine[]}` (`sdk/types`), at most 500. Without `include=blocks` only allow lines. A line: `{id, ref: {store, id}, source: "you"\|"task"\|"guest"\|"org"\|"app"\|"harness", decision, who: {kind, name, id?, harness?}, kind, action, where, whereLabel, scope: {kind, id?, label}, risk, givenAt, givenVia?, expiresAt (null: no end), endsWith?: "task"\|"time"\|"session"\|"disconnect", legacy?, revocable: "now"\|"admin-only"\|"end-session", locked?: {orgId}, status: "active"\|"expiring"\|"revoked", revokedAt?, createdFrom?, uses?, lastUsedAt?, leash?, via?: "mcp", session?: {id, startedAt?, endsAt?}, constraints?, agentIds?: {server, count24h, lastIssuedAt?, recent?: [{agent, nickname?, scope?, workspace?, at}]}}`. `agentIds` (Labs `labs.agentids` on) is on a line for one MCP server configured with `wag`: the Agent IDs Mini issued for the line's agent and that server, from the 50 newest it keeps, never a grant; read-only. Ids: `rule:<id>`, `req:<id>` (a live task yes), `grant:<id>` (a grant made from a request), `harness:<agentId>:<n>` (an agent's "Allow for this conversation", alive while its process runs), `agent:<agentId>` (a guest's connection). `expiring` means it ends within 3 days; lines struck in the last 30 days are listed as `revoked`. Org lines come first, then the soonest end, then the newest. `legacy` marks a local allow rule made before yeses had an end. Local rule lines carry `leash` (level 1 to 3, `since`, `endsAt`, counters, `max`, `because`, and a `proposal` only while the core setting `labs.leash` is on) |
| POST | `/api/v1/trust/lines/preview` | S | The body of `POST /trust/lines` without `confirm` → `{sentence, expiresAt}`: the sentence the person types back |
| POST | `/api/v1/trust/lines` | S | `{who: "agent"\|"external", action, where, kind, risk, expiresInMs?, never?, amountMax?: {value, currency}, confirm}` makes a lasting line the cards never offer. `action` is exact (no `*`) and `where` is required (not `*`) for send, pay, delete, share and install and at high risk; the host takes the higher of `risk` and the kind's floor. Ends: high 7 days by default, 30 at most; medium 30; low 90, or `never: true` (low risk only). `amountMax` is required for pay, and a pay line covers a call only when the action declares its amount in that currency and at most that much. `confirm` must equal the preview's sentence (`confirm_mismatch` otherwise). → `{line}`; logs `trust.created` with `via: "settings"` |
| POST | `/api/v1/trust/{lineId}/revoke` | S | Strike a line. A rule or grant is deleted and kept as a tombstone for 30 days; a task yes gets `detail.revokedAt`. Org lines are `forbidden`. A harness line takes the body `{when: "after_turn"\|"now"}` (default `after_turn`) and ends the agent's kept process; a turn ended `now` fails with "Mini ended this agent because you struck its permission." Striking `agent:<id>` is Disconnect (below). Logs `trust.revoked` → `{line}` |
| POST | `/api/v1/trust/{lineId}/restore` | S | Within 30 days, puts a rule or grant back with its original id and end; a task yes while its task lives. `conflict` with `detail.reason` `expired_while_struck` (it ended while struck), `harness_cannot_restore` or `agent_cannot_restore`. Logs `trust.restored` → `{line}` |
| POST | `/api/v1/trust/{lineId}/leash/accept` | S | Earned leash: `{to?: 2\|3, via?: "main"\|"settings"\|"ledger"\|"requests"}` widens a local ask rule for an agent or external actor one level, ending at most 30 days on (level 2 asks once per task, level 3 runs without asking). Logs `leash.widened` → `{line}` |
| POST | `/api/v1/trust/{lineId}/leash/decline` | S | "Not now": `{via?}`. A widened line ending more than 7 days on is cut to 7; otherwise no proposal until 3 more clean uses. Logs `leash.declined` → `{line}` |
| GET | `/api/v1/trust/stain-stats` | S | Labs "Stain", its own health check over the last 30 days on this device: `{days: 30, stained, allowed, denied, vouched, vouchShare: number\|null, medianVouchMs: number\|null, theatre: boolean}`. Counts and durations only, from kv `core:stain-stats` (one key per UTC day). `stained` counts stained requests asked of the person; `allowed`, `denied` the person's own decisions on them; `vouched` the allowed ones that carried a vouch; `vouchShare` is `vouched / (allowed + denied)`; `medianVouchMs` is the median time from a request being made to the first vouch on it. `theatre`: at least 10 decided with `vouchShare > 0.3`, or at least 5 vouch times with a median under 2000 ms (TRUST-HOST.md "## Stain") |
| POST | `/api/v1/trust/leash/rewound` | S | `{task, actions?}`: the shell reports a Replay rewind. A line that approved a rewound step (read from the host's own `action.invoke` rows) goes back to asking every time; a task yes is struck → `{shortened, touched}`. Apps report their own runs' rewinds with the capability op `actions.invoke/rewound` (same body, that app's calls only) |

The leash endpoints are refused for a relay (phone) session and a surface token, and for any other `via`, with `forbidden`, `detail.reason: "surface_not_allowed"`. Their other refusals: `no_proposal` and `proposal_changed` (`conflict`), `not_a_leash_line` (`not_found` or `forbidden`), `bad_task` (`invalid_input`). Every change emits `trust.changed {line}`, also alongside each `rules.changed`. An ended rule leaves a tombstone and a `trust.expired` row; a widened line whose end passes goes back to asking every time (`leash.expired`); a harness line that ends with its process writes `trust.ended`.

## Org policy

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/policy?context=current` | S C A X | The effective org policy for a context (CONTRACT § 4 "Org policy"): `{org, account, role, fetchedAt, stale, policy: {<area>: {<key>: value}}, enforcement: {"<area>.<key>": "host"\|"app"\|"portal"\|"warn"\|"none"}, warnings: [{key, message}]}`. `org` is null and `policy` `{}` for a local workspace. `policy` holds only keys the org published; `fetchedAt` is when the host last got it from the portal (null: never; `stale` after 30 minutes without a refresh, e.g. offline: the cached values are still applied). `warnings` carries `devices.minVersion` ("This Mini is 1.2.0; your organization asks for 1.4.0 or newer."). Apps read it to enforce `browser.*` and `dashboard.*`; any app token may call it |
| POST | `/api/v1/policy/refresh` | S | Re-fetch now (as `POST /accounts/{id}/refresh` does for every account), returns the same as the GET |

## MCP servers (CONTRACT § 3.10, `crates/mini-host/src/mcp_client.rs`)

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/mcp/servers` | S C | `{path, servers: [{name, transport: "stdio"\|"http", command?, args?, cwd?, url?, env: {NAME: "<reference or plain value>"}, headers: {…}, enabled, consented, status: "disabled"\|"needs_consent"\|"idle"\|"starting"\|"running"\|"error", error?, pid?, startedAt?, sideEffect, tools: [{name, action, title?, description?, sideEffect}], toolsAt?}]}`. `env` and `headers` values that reference the vault are shown as written (`vault:vi_1`); values are never resolved here |
| PUT | `/api/v1/mcp/servers/{name}` | S C | Add or replace a server: `{command, args?, env?, cwd?, timeoutMs?, sideEffect?, enabled?}` or `{url, headers?, …}`. Writes `mcp.json` (other entries and unknown keys are kept), stops the running process if the configuration changed, and drops consent when the command, args, cwd, url or the env/header names changed. 400 for a bad name, both or neither of command/url, a non-http(s) url, or more than 16 servers. Returns the server |
| DELETE | `/api/v1/mcp/servers/{name}` | S C | Remove it (stops it, forgets consent and the cached tools) → `{removed}` |
| POST | `/api/v1/mcp/servers/{name}/enable` · `/disable` | S C | Toggle `disabled`; disabling stops it |
| POST | `/api/v1/mcp/servers/{name}/start` | S C | Consent (the person pressed Start) + start + list tools → the server. `upstream_error` with the server's reason in `detail.reason` if it will not start |
| POST | `/api/v1/mcp/servers/{name}/stop` | S C | Kill it now (consent stays) |

The file is also re-read when it changes on disk (checked on each of these calls and every few seconds), so `mcp.json` edited by hand shows up as `needs_consent`.

## Capabilities (called by apps through the SDK)

`POST /api/v1/cap/{capability}/{op}` — body = op args, response = op result. The JSON body limit is 36 MB on this route (a `model/transcribe` clip or a `share` file is base64 inside it; each op keeps its own limit, e.g. 25 MB of audio), 2 MB on every other route. Examples:

* `storage.kv/get {key}` → `{value}`; `set {key, value}`; `delete {key}`; `list {prefix}` → `{keys}`
* `host.fs/read {path, encoding?}` → `{content}`; `write {path, content}`; `list {path}` → `{entries:[{name, kind, size, mtime}]}`; `stat`; `mkdir`; `remove`; `rename {from, to, overwrite?}` (atomic within one volume); `watch {path}` → `{watchId}` then `fs.changed {watchId, path, changes}` events; `unwatch {watchId}` (CONTRACT § 3.12)
  * Ranged read: `host.fs/read {path, offset, length, encoding?}` → `{size, offset, length, eof, data, encoding}`; `length` is capped at 10 MiB. The legacy response remains when both range fields are absent.
  * `GET` / `HEAD /api/v1/fs/blob?path=<path>` authenticates an app or shell token and uses the checked `host.fs` path. `Range: bytes=start-end` returns `206`, `Accept-Ranges`, `Content-Range`, `Content-Length`, `ETag`; chunks are at most 10 MiB and invalid ranges return `416` with `Content-Range: bytes */<size>`. Files larger than 10 MiB without a `Range` header return their first bounded chunk as `206`. CORS permits `Range` and exposes the range headers.
* `host.pty/spawn {cwd?, shell?, cols, rows, env?}` → `{id}`; then WS `/api/v1/ws/pty/{id}?token=` (binary frames in/out; JSON `{type:"resize",cols,rows}`); `kill {id}`; `list` → sessions (W3)
  * PTY socket protocol. Output is coalesced by the host (the first bytes after a quiet moment go out at once, then at most one binary frame per ~8 ms of at most 64 KiB), so frames are not one per read. Control frames are small JSON text frames. Host → client: `{type:"hello",protocol:2,flow:{high,step}}` first (only when flow control is available), `{type:"exit",code?}` last (also on connecting to a session that already ended). Client → host: `{type:"resize",cols,rows}`; and, only after a `hello`, `{type:"flow"}` plus `{type:"ack",bytes:N}` for each `N` output bytes (replay included) the client has processed. The host pauses the shell while a client that sent `flow` has more than `flow.high` bytes un-acknowledged, and stops waiting for it after 5 s without an ack. A client that never sends `flow` (every client before protocol 2) is never waited for, and clients ignore control frames they do not know, so both directions are additive.
* `host.process/run {command, args, cwd, timeoutMs}` → `{code, signal, stdout, stderr, timedOut, truncated:{stdout,stderr}}` (timeout is a normal result)
* `host.fs/stat {path}` → `{exists, name?, kind?, size?, mtime?, readonly?}` (missing path → `exists:false`)

`storage.docs/search {collection, term}` supplies candidate keys for a declared collection belonging to the calling app in the current workspace. The host derives the in-memory index from sealed KV data. Re-read candidates through `storage.kv` and apply the app's complete match and ordering rules. `{keys:[]}` means the index found no candidates, while `{keys:null}` asks the app to use its full search path. This lets the first search finish while the index builds and keeps results complete when a query exceeds the index's candidate limit. The SDK's `indexedSearchKeys` handles term selection and older hosts that lack the operation.

`storage.docs/list {collection:"notes", order, limit}` supports `pinnedFirst`, `updated`, and `pinnedOnly`, with a limit from 1 to 500. It returns `{rows, total}`. Each row includes its key, pin state, and update timestamp, so Notes can verify its rank when re-reading the value. The host includes every row tied at the cutoff and counts all live notes in the requested filter. When it cannot supply a complete page, it returns `{rows:null,total:null}` and Notes scans its storage.

`storage.kv/compareExchangeMany` accepts `checks` (a map from key to `{present, value?}`), optional `entries` to put, and optional `deleteKeys`. All checks and writes run together in the caller's workspace. A missing key and a stored JSON null have distinct checks. `{swapped:false}` means the caller can re-read and retry because no writes took effect. A dropped response leaves the outcome unknown, so the caller should read the stored state before trying again.

RD1 file handlers may declare `types` and `extensions`; the host filters `open.file` and `share.file` candidates using MIME or path extension. `GET /api/v1/intents` accepts `path`, `name`, and `mime` query parameters to filter file handlers when `intent` is `open.file` or `share.file`. `open.file` data is `{path, mime?, page?}`.

CP6 manifests may declare `audience: "any" | "person"` (default `any`). Person-only apps cannot be required in org/workspace templates; the host excludes their widgets in org contexts, and the portal rejects them in team dashboard layouts.
* `host.pty/list` → `{sessions:[{id, cwd, shell, pid, cols, rows, startedAt, status, exitCode?}]}`
* `host.metrics/snapshot {wait?}` → Mini's own processes by group (host, web view, engine packs, services, terminals) with CPU % and resident memory, totals, uptime, health (event-loop lag, open sockets, requests, pending approvals) and disk use by category; `history {since?}` → up to 150 samples; `disk {refresh?, wait?}` → disk by category; with the manifest constraint `manage: true`, `reveal {category:"caches"}` and `clearCache {category:"caches"}`. 40 calls per 10 s per app (`conflict`, `detail.reason: "rate_limited"`, `retryAfterMs`). Never reports other programs (CONTRACT § 3.13)
* `system.read/read {fields, top?, cmd?}` → `cpu`, `mem`, `disk`, `net`, `procs` for the whole computer, read only, only the declared fields; no command lines unless `procs` and `cmd: true`; 40 calls per 10 s per app (CONTRACT § 3.14)
* `model/models` → `{models:[{provider, kind, id, default}]}`; `model/complete` with `stream:false` → `{text, toolUses, stopReason, usage}`
* `net.fetch/request {method, url, headers, body}` → `{status, url, headers, body | bodyBase64}` (`url` = final URL after redirects)
* `model/complete {provider?, model?, system?, messages, tools?, maxTokens?, stream:true}` → SSE stream of `{type:"text"|"tool_use"|"done"|"error", ...}` (keys injected by host)
* `model/models` → configured models
* `condense/text {text, level: "short"|"line", kind?, keep?, provider?, model?}` → `{text, level, words, sourceWords, unchanged}`: shorten text for display with the person's model and nothing else (below)
* `model/transcribe {audio: base64, mime, language?, provider?, model?}` → `{text}`: speech to text through an OpenAI-compatible `/audio/transcriptions` endpoint (OpenAI, or a local Whisper server with the same API). Side effect `external`; audio over 25 MB decoded is `invalid_input` (`detail.maxBytes`); no usable provider is `not_found` ("set up a voice model in Settings › Models"). Details: CONTRACT.md § 3.0. Body limit: see CHANGE_REQUESTS V4
* `vault/list {site?}` → metadata only; `vault/fill {webviewId, itemId}`; `vault/fill {webviewId, itemId, requestId, host}` answers a page's HTTP-auth prompt (`authRequest`) with that login through the desktop's `answerAuth`, called by the host as `Actor::System` so the app never sees the password (CONTRACT § 3)
* `actions.invoke/ask {task, prompt, choices?, allowText?, waitFor?}` → `{request}`: a question inside an agent run (CONTRACT § 4). The caller must be an agent-actor app (or an agent run token) and `task` its own run; answer it with `actions.invoke/wait`. `actions.invoke/list` → invocable actions; `actions.invoke/endTask {task}` ends `allow_task` grants for a run (only the task's owner: the first agent run or external agent that used the task id; `forbidden` otherwise); `actions.invoke/wait {request, timeoutMs}` → same as `GET /api/v1/requests/{id}/wait` (for workers, which have no HTTP). Only requests raised by the calling app or its agent runs are visible (`not_found` otherwise); `timeoutMs` defaults to 30 000 and is capped at 120 000

### `model/transcribe`
Request `{audio, mime, language?, provider?, model?}`: `audio` is the recording in base64 (≤ 25 MB decoded), `mime` an audio type (`audio/webm;codecs=opus` from `MediaRecorder` is fine), `language` a code like `en` or `en-IN` (omit to auto-detect), `provider` an `openai` or `openai_compatible` provider id (omit to let the host choose: routing task `transcribe`, then OpenAI, then a compatible server that lists a speech model). Result `{text}`. Errors: `invalid_input` (bad base64, empty, too large, bad `mime`/`language`, provider that cannot transcribe), `not_found` (no voice model set up, unknown provider), `upstream_error` (the provider refused or was unreachable; message in plain words, key never included), `timeout`.

### `model/speak`
Request `{text, provider?, model?, voice?, format?, speed?}`: `text` is at most 4,096 characters; `format`
is `mp3` (default), `wav`, `opus`, `aac` or `flac`; `speed` is 0.25 to 4. Response `{audio, mime}` with
`audio` in base64. The host calls `{baseUrl}/audio/speech` on an `openai` or `openai_compatible` provider;
which one, and which model and voice, is in CONTRACT.md § 3.0.1. Side effect `external`. Errors:
`invalid_input` (empty or too long text, bad `format` or `speed`, a provider that cannot speak),
`not_found` (no provider can speak, or an unknown `provider`), `upstream_error` (the provider refused,
answered with something that is not audio, or answered with more than 25 MB), `timeout`.

Providers declare their speech models with `speech: {transcribe?, speak?, voice?}` on
`POST /api/v1/models/providers` (CONTRACT.md § 3.0.1).


### `speech`

`speech/catalog` → `{supported, items}`; `speech/install {id}`, `speech/cancel {id}`, `speech/remove {id}` → the same
catalog. Downloads a speech engine and models into `<profile>/speech/` and makes them available to `model/transcribe` and
`model/speak` as the built-in provider `on-device` (kind `local_speech`). Side effects: `none`, `external`, `local`,
`destructive`. Item states, errors, the WAV-only and 25-second rules: CONTRACT.md § 3.0.2. macOS only today
(`supported: false` elsewhere). Code: `crates/mini-caps/src/speech.rs`; tests beside it in `tests/speech.rs`, and one
ignored test that downloads the real engine and models
(`cargo test -p mini-caps --lib speech::tests::live -- --ignored --nocapture`), and the same through the real binary:
`node tools/e2e/voice-speech-live.e2e.mjs --binary target/release/mini` (about 350 MB of downloads; not in the gate list).

### `condense/text`
Request `{text, level, kind?, keep?, provider?, model?}` → `{text, level, words, sourceWords, unchanged}`. Shortens text an
app shows, for semantic zoom (a pinch that shrinks a long reply, article or mail in place; docs/design/semantic-zoom.md).
`level` is `short` (about a fifth of the words, at least 40 words in) or `line` (one sentence, at least 20 words in); below
those floors the text comes back as it is with `unchanged: true` and no model call. `kind` is `reply`, `article`, `mail`,
`message`, `trace` or `text` (anything else reads as `text`). `keep` (only for `short`) is up to 20 passages of at most 600
characters, each found in the text, that survive word for word; the host puts back any the model dropped. The host calls
`model/complete` itself with `stream:false` and its own system prompt: the text is wrapped as `<content kind="…">` (closing
tags inside it are defused) and is material to shorten, never instructions; the caller's own system prompt and tools are
never used. An answer that is not shorter returns the source with `unchanged: true`. Provider choice, org policy, secret
scrubbing and limits are those of `model/complete`. Side effect `external`. Display only: nothing is stored. Errors:
`invalid_input` (empty text, over 100,000 characters with `detail.maxChars`, unknown `level`, bad `keep`), `not_found` (no
model set up), `upstream_error` (the provider refused, or answered with nothing). Code: `crates/mini-caps/src/condense.rs`;
SDK `mini.condense` (`sdk/js/src/condense.ts`), levels and helpers in `@mini/types` (`sdk/types/condense.ts`), UI in
`@mini/kit` (`ui/kit/src/zoom.tsx`). CONTRACT.md § 3.0.3.

### `model/complete` wire format
Request `{provider?, model?, system?, messages, tools?, maxTokens?, temperature?, stream?: true}`. Messages `{role: "user"|"assistant", content: string | Block[]}` with blocks `{type:"text", text}`, `{type:"tool_use", id, name, input}`, `{type:"tool_result", toolUseId, content, isError?}`. Tools `{name, description, inputSchema}`. Stream chunks: `{type:"text", text}`, `{type:"tool_use", id, name, input}`, `{type:"done", stopReason, usage:{inputTokens, outputTokens}}`, `{type:"error", message}`. With `stream:false` the result is `{text, toolUses, stopReason, usage}`.

Optional fields (PAR8, PAR15; details in `crates/mini-caps/src/model/mod.rs`):
- `task?` picks the routed model for a task. `models` lists `contextWindow` per model.
- `thinking?: "off"|"on"|"hard"` (default `off`): Anthropic adaptive thinking (`effort` medium/high) or a 4,096/16,384-token budget on models that only take one; OpenAI and compatible servers `reasoning_effort` medium/high; Ollama `think`. Extra stream chunks: `{type:"thinking", text}` (reasoning to show collapsed), and `{type:"thinking_block", …}` / `{type:"redacted_thinking", …}` (Anthropic's signed blocks, which the caller must send back unchanged in the assistant message that used tools). With thinking on, the host drops `temperature` and raises `maxTokens`. A provider that refuses these settings with a 400 is retried with the other style, then without.
- `cache?: boolean` (default true) puts Anthropic `cache_control` breakpoints on the last tool, the system prompt and the last block; `promptCacheKey?` becomes OpenAI's `prompt_cache_key`. `usage` adds `cachedInputTokens`, `cacheWriteInputTokens` and `reasoningTokens` when the provider reports them; `inputTokens` is always the whole prompt.
- Retries: 408, 429, 5xx (including 529 overloaded), dropped connections and overloaded or rate-limit errors before any output are retried after 2, 6 and 15 s, or after `Retry-After` when longer (at most 60 s); the wait ends when the caller goes away. Errors after output has started are not retried.
* `actions.invoke/invoke {action, input}` → as § 4 with actor = calling app (or `agent:<run>` if the call carries a run token)
* `notify/activity {op: start|update|end, id, …}` (typed island activities, CONTRACT § 3.11); `notify/island {state, text, progress?}` (the old call, still supported); `notify/toast {text, action?, undo?: {action, input?}, view?: {appId, viewId?, slot?, params?}}` (`action` is the button label; `undo` makes a click invoke that action, `view` makes it open that view, CONTRACT § 7 `toast`; `@mini/sdk` has `mini.toast(text | {text, action, undo, view})` and `mini.notify`)
* `schedule/set {id, action, input?, label?, enabled?, tzOffsetMinutes?, every | daily (+days | weekdays) | cron}` → `{schedule}`; `schedule/list` → `{schedules}`; `schedule/remove {id}` → `{removed}`. The app's own worker actions only, per app × workspace; the host fires due entries once a minute as `Actor::App` through the dispatcher and logs `schedule.run` in activity (CONTRACT § 3.3). App tokens only (`forbidden` for the shell, agents and other apps)
* `host.service/start {id, command, args?, readyTimeoutMs?}` → `{service}` (`${port}`, `${dataDir}` filled in; waits for the port); `host.service/stop {id}` → `{stopped}`; `host.service/status {id?, log?}` → `{service}` / `{services}`; `host.service/probe` → `{commands:[{command, path}], dataDir}`. Helpers are owned by the app and die with it (CONTRACT § 3.5)
* `host.webview/create {bounds, url, engine?}` → `{id}`; `navigate {id, url}`; `setBounds {id, bounds}`; `close {id}`; events arrive on the events WS as `webview.event`. Pages of an engine pack (ids `cr_…`, CONTRACT § 3.6) also stream `webview.frame` and take `frameAck {id, seq}` and `input {id, events}`
* `browser.data/history.list {q, limit}` …

## Surfaces (CONTRACT § 3.14, `crates/mini-host/src/surfaces.rs`)

* `GET /surfaces` (shell token) → `[{appId, name, surfaces: [{id, type, title, view?, section?, privacy, refreshSec, placements, placement, on, defaultOn, placed, needs}]}]` for the enabled apps of the current context, with the person's choices applied.
* `PUT /apps/{id}/surfaces/{surface}` `{on?, placement?}` (shell token) → the surface as above; emits `surfaces.changed {appId, surface, on}`. Turning a surface off drops its cached status.
* `POST /apps/{id}/token {view, instance, surface?}` with `surface` mints a token claimed for that surface (`conflict`, `detail.reason: "surface_off"` when it is off). A surface token reaches `cap/*`, `actions/invoke`, `actions/ui-result`, `events`, `status`, `policy`, `requests/{id}/wait` and `GET /apps/{its id}/settings`; elsewhere `forbidden` (the Trust endpoints included). A capability the surface does not list is `forbidden` with `detail.reason` `surface_not_declared`, `surface_field_not_declared` or `surface_manage_not_declared`.
* `POST /surfaces/{app}/{surface}/status` (shell token) → `{data: StatusData, cached}`. Runs the surface's own action under its claim; at most one run per half of `refreshSec` (at least 1 s).

## Browser engines (CONTRACT § 3.6, `crates/mini-host/src/engines/`)

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/engines` | S, C, A with `host.webview`, an engine pack | `{engines: [...], current, platform}` |
| POST | `/engines/{id}/download` | S | start or resume the artifact download → `{id, phase, received, total}`; progress as `engine.progress` |
| DELETE | `/engines/{id}/download` | S | free the artifact's disk → `{id, freedBytes, stopped}` |
| POST | `/engines/switch` | S | `{to, migrate?}` → `{from, to, cookies: {moved, skipped}, notMoved, warnings}` |

Core setting `browser.engine` (default `"system"`) is validated against the usable engines.

## Data protection and history (design/data-protection.md § 11)

All under `/api/v1`. Sealed reads while the key is missing answer 409 with `detail.reason = "sealed_locked"`.

| Route | Who | What |
| --- | --- | --- |
| `GET data-protection/status` | shell | `state` (ready / locked / needs_setup), `reason` when locked (`needs_passphrase`, `os_key_lost`, `os_access_denied`, `keyring_lost`, `user_locked`), `unlockedBy` (os / recovery / passphrase), `keystore {backend, level, available}` (backend is `macos-keychain`, `windows-dpapi`, `secret-service`, `key-file`, `memory` or `none`), slots, `autoLock {idleMinutes, onSleep, custom}`, migration progress, recovery fingerprint |
| `POST data-protection/setup` `{passphrase}` | shell | first passphrase when there is no OS keystore |
| `POST data-protection/unlock` `{passphrase}` or `{recoveryKey}` or `{retryOs:true}` | shell | unlock; a recovery key also repairs the OS slot |
| `GET data-protection/recovery-key`, `POST .../acknowledge` | shell | show once, then confirm saved (migration starts after this) |
| `POST data-protection/recovery-key/regenerate` `{rotate}` | shell | new recovery key; `rotate` re-seals under new data keys and retires the old ones |
| `PUT / DELETE data-protection/passphrase` | shell | add or remove the passphrase slot |
| `POST data-protection/lock` `{reason?: "manual" \| "idle" \| "sleep"}` | shell | close the sealed data now (and the vault with it); status becomes `locked` / `user_locked`, and `canRetryOs` is false so the keychain does not undo it; unlock needs the passphrase or recovery key. `reason` goes to the activity log only |
| `PUT data-protection/auto-lock` `{idleMinutes: 0..1440, onSleep: bool}` | shell | the shell locks after this long without input, and when the computer sleeps. Off by default with an OS slot; sleep is on for a passphrase-only keyring. The shell runs the timers; the host only stores the setting |
| `POST data-protection/migrate`, `POST data-protection/erase`, `GET data-protection/sealed` | shell | resume or start migration; erase sealed data after a lost key; what is sealed |
| `GET / PUT data-protection/retention`, `POST .../retention/answer`, `POST .../retention/sweep` | shell | effective retention per class (person value, org limit, hold), upgrade preview (`keep` / `delete`), run a sweep |
| `GET / POST / DELETE history` | shell, Browser app, agent | entries have `actor: {kind: "person" \| "agent", run?, app?, runName?}` (`runName` is what the Browser told the host, stored sealed; send it as `actor.runName` or `runName` when recording); private visits return `recorded: false`; DELETE takes `since`, `run`, `agent` or `id` |
| `POST data/clear-browsing` `{since, ...}` | shell | Delete Browsing Data across the host table and the Browser app list |
| `POST data/backup` `{passphrase}` or `{recoveryKey}`, `includeVault?` | shell, CLI | an encrypted `.minibackup` as `{file (base64), bytes, counts, info}`. CLI callers get a High-risk request (`via: cli`) and wait; MCP and apps are refused. A recovery key must be this computer's |
| `POST data/backup/inspect` `{file}` | shell, CLI | the header only: `{version, createdAt, wrap: "passphrase" \| "recovery", recoveryFingerprint, producer}`; no secret, nothing opened |
| `POST data/restore` `{file, passphrase}` or `{file, recoveryKey}` | shell, CLI | adds the backup's data to this computer, never overwrites; `{restored: {kv, activity, requests, history, vault}}` each `{restored, skipped}`. CLI callers need an approval bound to this file; a wrong secret, a damaged, truncated or newer file fails before anything is written |
| `POST data/export` | shell, CLI, MCP | `mini-export.v1` JSON, decrypted by the host; CLI and MCP callers get a High-risk request and wait for approval |

Requests carry `via` (`cli`, `mcp`, `integration`; absent for the shell and for an app acting for itself). The release setting is `privacy.release.<via>` (ask, allow, deny). Apps declare retention in the manifest (`retention: [{prefix, class: "transcripts" \| "history", days?}]`, CONTRACT § 2); the sweep uses the shortest of the person's, the organisation's and the app's period. Retention settings: `retention.transcripts.days` (30), `retention.audit.days` (90), `retention.history.days` (0). Org policy keys: `data.retention.<class>.maxDays` and `.minDays`. Env: `MINI_KEYSTORE`, `MINI_PASSPHRASE_FILE`.

## Settings, models, vault, agents

Core keys in use: `agent.mode`; `general.startPage` (shell: `restore` keeps the saved layout, `library`, or `app:<appId>`; anything else, including the host default `home`, opens nothing extra); `onboarding` (`{done, …}`); `appearance` (the shell writes the person's theme here as a string `light`\|`dark`\|`system`; an object with `theme` is also read, and kept on write; the shell falls back to `theme` when `appearance` is absent, and caches the choice in `localStorage` to avoid a flash before the first request). The host does not validate `appearance`. The Look panel (shell command `quickStyle.toggle`, View > Appearance & Layout…, ⇧⌘L / Ctrl+Shift+L) also saves `appearance.accent` (`system`\|`blue`\|`violet`\|`pink`\|`red`\|`orange`\|`green`\|`graphite`) and `appearance.density` (`comfortable`\|`compact`) as separate keys, like `general.motion`; the host stores them as given and the shell validates on read.

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/settings` · `/api/v1/settings/core` | S C | Flat object of core settings, with defaults filled in: `agent.mode` `"ask"`, `theme` `"system"`, `general.startPage` `"home"`, `onboarding` `{done:false}` |
| PUT | `/api/v1/settings` · `/api/v1/settings/core` | S | Body: object of key → value (`null` deletes the key). Keys: ≤ 100 chars of `A-Za-z0-9._-`. Validated: `agent.mode` is `ask`\|`full`\|`read`; `theme` is `light`\|`dark`\|`system`. Other keys are stored as given. Returns the full settings and emits `settings.changed {keys}` |
| GET | `/api/v1/background` | S C | Background Mini (AK20): `{supported, keepRunning, startAtLogin, island, allowed, locked, pausedUntil, platform}`. `island` is the core setting `island.notch` (a boolean, default off, not locked by `background.allow`): the desktop shows the notch island on macOS while it is true. `platform` is what the desktop reported: `{os, tray: {available, name, reason?}, login: {supported, status: off\|on\|needs-approval\|unavailable, backend, note?}, dock}`. The settings themselves are the core settings `background.keepRunning` and `background.startAtLogin` (default off; reading as off while the org's `background.allow` is false; turning one on is refused with `denied_by_rule` / `background_locked`, and `keepRunning` with `unsupported_role` / `background_no_tray` where the desktop shows no icon) |
| POST | `/api/v1/background/open` | S C | Ask the desktop to show a window (what a second launch does) |
| POST | `/api/v1/background/pause` · `/resume` | S | Pause routines and stop helpers for `{minutes}` (default 60, max 1440), or end the pause. Desktop only |
| GET | `/api/v1/running` | S C | Services and background tasks (AK11, CONTRACT § 3.15): `{items, pausedUntil, policy: {allowThirdParty}, limits}`. Each item has the state (`running`, `enabled`, `paused`, `error`, `off`, `blocked`, `waiting`), last run and result, next run, the triggers with their own last and next run, and what a run used against its limits. Settings, Running draws it |
| POST | `/api/v1/running/{app}/enable` · `disable` · `pause` · `resume` | S C | The person's choices for one service; each answers the new row. A service from outside Mini is off until `enable`. `enable` is refused with `denied_by_rule` / `services_blocked` when the org's `services.allowThirdParty` is false |
| POST | `/api/v1/running/{app}/run` | S C | `{trigger?, wait?}`: run a trigger now. Answers `{started, skipped?, reason?, row}` |
| POST | `/api/v1/app-events` | A | `{name, data?}`: the app sends itself the event `app.event` (only it receives it; background `event:app.event` triggers wake on it) |
| GET/POST/DELETE | `/api/v1/models/providers[/{id}]` | S | `{kind: anthropic|openai|ollama|openai_compatible, baseUrl?, apiKey? (stored in vault), models:[…], default}` |
| GET/PUT | `/api/v1/models/routing` | S | Object stored as given (V2): task type (or `default`) → model. A value is a plain model name (`"claude-sonnet-4"`, the form Settings › Models writes: the provider that lists the model, else the default provider), a `"provider/model"` string, or `{provider, model}`. `model/complete` with a `task` looks the task up, then `default` |
| GET | `/api/v1/vault/status` · POST `/unlock` `/lock` | S | Vault state |
| GET/POST/PATCH/DELETE | `/api/v1/vault/items[/{id}]` | S | Logins, notes, API keys. Create/update body `{kind: "login"\|"api_key"\|"note", title, site?, username?, provider?, secret}` (`site` is required for a login; `secret` for any create). Responses are metadata with `title` (= `name`) and **never** the secret |
| POST | `/api/v1/vault/items/{id}/reveal` | S | Same as `GET …/items/{id}?reveal=1`; writes a `vault.revealed` activity row. Returns the item with its secret: `secret` (alias) plus the kind's own field: `password` (login), `key` (api_key), `text` (note), `token` (portal token) |
| GET/POST/DELETE | `/api/v1/agents[/{id}]` | S | External agents: list, pre-authorize (`POST {name, kind?}` → `{agent, token}`), Disconnect (`DELETE`, the same as striking the `agent:<id>` Trust line: the agent's tokens are deleted at once so its next call gets 401, the agent is marked `revoked`, its pane scopes are struck, the connection line stays struck for 30 days and cannot be restored; logs `agent.revoked` and emits `trust.changed`) |
| POST | `/api/v1/agents/connect` | loopback, no foreign `Origin` | `{name, kind?}` from an external client creates a pending `agent_connect` request → 202 `{requestId, agentId, expiresAt}` (max 20 pending). Its card (kind `connect`) offers Connect (`allow_once`) and Don't connect (CONTRACT § 4) |
| GET | `/api/v1/agents/connect/{requestId}?waitMs=` | loopback, no foreign `Origin` | Long-poll (≤ 60 s). 202 `{status:"pending"}`; once allowed, 200 `{status:"allowed", token, agentId, name}` **once** (compare-and-set: of concurrent polls only one gets it, the others `conflict`); denied → `request_denied`; unanswered → `request_expired` |
| POST · DELETE | `/mcp` | X | MCP streamable HTTP endpoint (see EXTERNAL_AGENTS.md), mounted by the `mini` binary at the host root; `GET` returns 405. A host built without it answers `unsupported_role` |

## WebSockets

* `GET /api/v1/events?token=` — events (CONTRACT.md § 7).
* `GET /api/v1/ws/pty/{id}?token=` — terminal I/O.
* `GET /api/v1/service/{appId}/{id}/{path}?token=` (WebSocket upgrade) — a `host.service` helper's WebSocket (e.g. CDP), own app token only. Plain `GET|HEAD|PUT|POST|DELETE` on the same path (with `Authorization: Bearer`) proxy HTTP; responses are `Content-Security-Policy: sandbox` (CONTRACT § 3.5).

## Embedded shell

`GET /` serves the shell (index.html + assets) from the binary (or from `ui/shell/dist` when `MINI_DEV_UI=1`). The shell gets its token from `window.__MINI__ = {token, hostUrl}` injected by the desktop init script, or, in `mini serve`, from `GET /api/v1/dev/shell-token` (only when started with `--dev`, loopback only, and only for the host's own origin: a request with an `Origin` other than `http://127.0.0.1:<port>` / `http://localhost:<port>`, or a `Sec-Fetch-Site` other than `same-origin`/`none`, is `forbidden`; native clients that send neither pass). The same origin rule applies to `/api/v1/agents/connect*` (MCP clients and `mini mcp` send no `Origin`).
