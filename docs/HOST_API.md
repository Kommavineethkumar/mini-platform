# Host API (v1)

Base: `http://127.0.0.1:{port}`. JSON in/out. Auth: `Authorization: Bearer <token>` (shell, app, agent-run, external-agent or CLI token). Errors as in CONTRACT.md § 8. Times are unix milliseconds. Ids are prefixed strings (`ws_`, `app_`, `req_` …).

Who may call: **S** shell token, **A** app token (own app only), **X** external agent token, **C** CLI token. Most management endpoints are S/C only.

## Status and context

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/status` | any | `{version, role, profile, uptimeMs, portals:[{id,url,status}]}` |
| GET | `/api/v1/contexts` | S C | Tree: `{ local: [{id,name,folder?}], accounts: [{id, portalUrl, user:{id,email,name}, orgs:[{id,name,role, workspaces:[{id,name,role, projects:[{id,name,role}]}]}]}], active: Context }` |
| PUT | `/api/v1/contexts/active` | S | Body `Context` `{ account?: string, org?: string, workspace: string, project?: string }`; emits `context.changed` |
| POST | `/api/v1/local/workspaces` | S | `{name, folder?}` → workspace |
| PATCH/DELETE | `/api/v1/local/workspaces/{id}` | S | rename / set folder / delete |

Local workspace ids look like `local:ws_…`; portal ones `acct_…/ws_…`.

## Accounts (portal connections)

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/accounts` | S | Connected portals |
| POST | `/api/v1/accounts` | S | `{portalUrl, email, password}` or `{portalUrl, inviteToken, email, name, password}` → signs in or accepts invite + registers; stores portal token in vault |
| DELETE | `/api/v1/accounts/{id}` | S | Sign out / leave this Mac (removes cached org data and org-scoped installs) |
| ANY | `/api/v1/portal/{accountId}/{*path}` | S, A with `portal.api` | Proxy to `{portalUrl}/portal/v1/{path}` with the account's portal token |

## Apps, catalog, packages

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/apps?context=current` | S C X | Installed apps visible in a context: `[{id, version, name, icon, manifest, scope, enabled, required, source}]` |
| GET | `/api/v1/apps/{id}` | S C | One app + grants + settings + storage usage |
| GET | `/api/v1/catalog?context=current&q=` | S | Listings visible in the context (local bundled catalog + each portal): `[{packageId, version, name, publisher, description, icon, category, scopeKind, scopeId, availability: available|required, installed, updateAvailable, source: "local"|"portal:<acct>"}]` |
| POST | `/api/v1/apps/install` | S C | `{source: {kind:"catalog", from:"local"|"<acct>", packageId, version?} | {kind:"file", path}, scope: {kind:"user"|"workspace"|"project", id?}}` → `{status:"installed", app}` or `{status:"review", review}` when permissions need confirmation |
| POST | `/api/v1/apps/install/confirm` | S | `{reviewId, grants:[capabilityIds accepted]}` |
| DELETE | `/api/v1/apps/{id}?scope=` | S C | Uninstall (keeps data for 30 days unless `purge=1`) |
| POST | `/api/v1/apps/{id}/enable` · `/disable` | S | Toggle |
| GET/PUT | `/api/v1/apps/{id}/settings` | S, A (own) | Settings object validated against manifest settings |
| POST | `/api/v1/apps/{id}/token` | S | Mint an app token for an iframe instance: body `{instance?}` → `{token, expiresAt}` (valid while the shell runs; revoked on uninstall/disable) |
| GET | `/api/v1/apps/{id}/icon` | any | SVG |
| GET | `/apps/{id}/{version}/{*path}` | any | Serves unpacked package files (ui/…), CSP: `default-src 'self' 'unsafe-inline' data: blob:; connect-src http://127.0.0.1:{port} ws://127.0.0.1:{port}` + manifest `net.fetch` hosts |
| POST | `/api/v1/packages/publish` | S C | `{path or base64 pkg, account, scope:{kind, id}}` → forwards to portal publish (L4, UF8) |
| POST | `/api/v1/dev/link` | S C | Dev mode: link an app folder for hot reload (`mini app dev`) |

## Views and layout

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/layout?workspace=` | S | `{panes:[{id, appId, viewId, slot, size}], dock?, sidebarPanel?, mode:"1"|"2"|"3"}` |
| PUT | `/api/v1/layout?workspace=` | S | Save layout |
| POST | `/api/v1/views/open` | S A X C | `{appId, viewId, slot?, params?}` → emits `view.open` to the shell |

## Actions, grants, rules, requests, activity

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/actions?context=current` | S C X A | Invocable actions: `[{id, appId, title, description, input, output, sideEffect, handler}]` |
| POST | `/api/v1/actions/invoke` | S C X A | See CONTRACT.md § 4 |
| POST | `/api/v1/actions/ui-result` | S, A (own) | `{invocation, output? , error?}` completes a `handler: "ui"` invocation |
| GET | `/api/v1/grants?app=` | S | Grants |
| DELETE | `/api/v1/grants/{id}` | S | Revoke |
| GET/POST | `/api/v1/rules` | S | List/create rules |
| PATCH/DELETE | `/api/v1/rules/{id}` | S | Edit/remove (org rules refuse) |
| GET | `/api/v1/requests?status=pending` | S | Inbox (A3) |
| GET | `/api/v1/requests/{id}` | S, requester | One request |
| GET | `/api/v1/requests/{id}/wait?timeoutMs=` | requester | Long-poll until decided/expired |
| POST | `/api/v1/requests/{id}/decide` | S | `{decision:"allow_once"|"allow_task"|"allow_always"|"deny", limits?, note?}` |
| GET | `/api/v1/activity?actor=&app=&q=&since=&limit=` | S, A with `activity.read` | Activity log (A5) |
| GET | `/api/v1/activity/stats?weeks=20` | S | Heat-grid counts per day + totals |

## Capabilities (called by apps through the SDK)

`POST /api/v1/cap/{capability}/{op}` — body = op args, response = op result. Examples:

* `storage.kv/get {key}` → `{value}`; `set {key, value}`; `delete {key}`; `list {prefix}` → `{keys}`
* `host.fs/read {path, encoding?}` → `{content}`; `write {path, content}`; `list {path}` → `{entries:[{name, kind, size, mtime}]}`; `stat`; `mkdir`; `remove`
* `host.pty/spawn {cwd?, shell?, cols, rows, env?}` → `{id}`; then WS `/api/v1/ws/pty/{id}?token=` (binary frames in/out; JSON `{type:"resize",cols,rows}`); `kill {id}`; `list` → sessions (W3)
* `host.process/run {command, args, cwd, timeoutMs}` → `{code, signal, stdout, stderr, timedOut, truncated:{stdout,stderr}}` (timeout is a normal result)
* `host.fs/stat {path}` → `{exists, name?, kind?, size?, mtime?, readonly?}` (missing path → `exists:false`)
* `host.pty/list` → `{sessions:[{id, cwd, shell, pid, cols, rows, startedAt, status, exitCode?}]}`
* `model/models` → `{models:[{provider, kind, id, default}]}`; `model/complete` with `stream:false` → `{text, toolUses, stopReason, usage}`
* `net.fetch/request {method, url, headers, body}` → `{status, url, headers, body | bodyBase64}` (`url` = final URL after redirects)
* `model/complete {provider?, model?, system?, messages, tools?, maxTokens?, stream:true}` → SSE stream of `{type:"text"|"tool_use"|"done"|"error", ...}` (keys injected by host)
* `model/models` → configured models
* `vault/list {site?}` → metadata only; `vault/fill {webviewId, itemId}`
* `actions.invoke/list` → invocable actions; `actions.invoke/endTask {task}` ends `allow_task` grants for a run; `actions.invoke/wait {request, timeoutMs}` → same as `GET /api/v1/requests/{id}/wait` (for workers)

### `model/complete` wire format
Request `{provider?, model?, system?, messages, tools?, maxTokens?, temperature?, stream?: true}`. Messages `{role: "user"|"assistant", content: string | Block[]}` with blocks `{type:"text", text}`, `{type:"tool_use", id, name, input}`, `{type:"tool_result", toolUseId, content, isError?}`. Tools `{name, description, inputSchema}`. Stream chunks: `{type:"text", text}`, `{type:"tool_use", id, name, input}`, `{type:"done", stopReason, usage:{inputTokens, outputTokens}}`, `{type:"error", message}`. With `stream:false` the result is `{text, toolUses, stopReason, usage}`.
* `actions.invoke/invoke {action, input}` → as § 4 with actor = calling app (or `agent:<run>` if the call carries a run token)
* `notify/island {state, text, progress?}`; `notify/toast {text}`
* `host.webview/create {bounds, url}` → `{id}`; `navigate {id, url}`; `setBounds {id, bounds}`; `close {id}`; events arrive on the events WS as `webview.event`
* `browser.data/history.list {q, limit}` …

## Settings, models, vault, agents

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET/PUT | `/api/v1/settings` | S | Core settings (appearance, agent mode, privacy) |
| GET/POST/DELETE | `/api/v1/models/providers[/{id}]` | S | `{kind: anthropic|openai|ollama|openai_compatible, baseUrl?, apiKey? (stored in vault), models:[…], default}` |
| GET/PUT | `/api/v1/models/routing` | S | Task-type → model (V2) |
| GET | `/api/v1/vault/status` · POST `/unlock` `/lock` | S | Vault state |
| GET/POST/PATCH/DELETE | `/api/v1/vault/items[/{id}]` | S | Logins, notes, API keys (secrets returned only on explicit `reveal=1` from S) |
| GET/POST/DELETE | `/api/v1/agents[/{id}]` | S | External agents: list, pre-authorize, revoke; `POST /api/v1/agents/connect {name, kind}` from an external client creates a pending `agent.connect` request and returns `{requestId}`; `GET /api/v1/agents/connect/{requestId}` returns the token once allowed |
| POST | `/mcp` | X | MCP streamable HTTP endpoint |

## WebSockets

* `GET /api/v1/events?token=` — events (CONTRACT.md § 7).
* `GET /api/v1/ws/pty/{id}?token=` — terminal I/O.

## Embedded shell

`GET /` serves the shell (index.html + assets) from the binary (or from `ui/shell/dist` when `MINI_DEV_UI=1`). The shell gets its token from `window.__MINI__ = {token, hostUrl}` injected by the desktop init script, or, in `mini serve`, from `GET /api/v1/dev/shell-token` (only when started with `--dev`, loopback only).
