# Mini app contract (v1)

The Rust source of truth is `crates/mini-contract`; `sdk/types` mirrors it in TypeScript. If this document and the code disagree, raise it — do not silently diverge.

## 1. Package format (`.minipkg`)

A zip archive (deflate) containing:

```
manifest.json        required
ui/index.html        required if the app has views (any static files under ui/)
worker.js            optional, ES module, runs headless in the host (QuickJS)
icon.svg             optional, 16-px-grid stroke icon, currentColor
README.md            optional
```

* `sha256` of the archive bytes identifies a version. Portal stores it; host verifies on download.
* Max 50 MB per package. Paths must be relative, no `..`, no symlinks.
* Signing (later): `signature.json` with an ed25519 signature over the sha256 by the publisher key. v1 hosts accept unsigned packages from the local dev catalog and from a trusted portal.

## 2. Manifest (`schema: "mini.app/v1"`)

```jsonc
{
  "schema": "mini.app/v1",
  "id": "dev.mini.notes",                // reverse-DNS, [a-z0-9.-], 3–100 chars, unique per portal
  "name": "Notes",
  "version": "1.0.0",                    // semver
  "publisher": { "id": "mini", "name": "Mini" },
  "description": "Quick notes for each workspace.",
  "icon": "icon.svg",
  "category": "productivity",            // browser|agent|developer|productivity|communication|data|admin|other
  "entry": { "ui": "ui/index.html", "worker": "worker.js" },
  "views": [
    { "id": "main", "title": "Notes", "slots": ["full-page", "pane", "sidebar-panel"], "default": "pane" }
  ],
  "actions": [
    {
      "id": "notes.create.v1",
      "title": "Create a note",
      "description": "Adds a note to the current workspace.",
      "input":  { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] },
      "output": { "type": "object", "properties": { "id": { "type": "string" } } },
      "sideEffect": "local",             // none | local | external | destructive
      "handler": "worker"                // worker | ui
    }
  ],
  "capabilities": [
    { "id": "storage.kv", "reason": "Keep notes" },
    { "id": "net.fetch", "hosts": ["api.example.com"], "reason": "Sync" }
  ],
  "settings": [
    { "key": "sort", "type": "enum", "title": "Sort by", "options": ["recent", "title"], "default": "recent" }
  ],
  "roles": ["desktop", "server"],        // where it can run; browser-only apps: ["desktop"]
  "minHost": "0.1.0"
}
```

### Slots
`full-page` (main area, single), `pane` (one of up to three panes), `dock` (bottom dock), `sidebar-panel` (inside the sidebar), `topbar-island` (island content), `window` (own Mini window; always allowed when a view exists).

### Side-effect classes
| class | meaning | default for agents |
| --- | --- | --- |
| `none` | reads or computes | allowed |
| `local` | changes data on this device inside Mini | allowed in Full mode, asks in Ask mode |
| `external` | sends data out or acts on a site/service | asks |
| `destructive` | deletes, overwrites, spends, pushes | asks; org policy may route to admins |

People acting through the UI are not asked for their own actions on their own apps.

## 3. Capabilities

Each capability has an id, optional constraints, and ops. Apps call `POST /api/v1/cap/{capability}/{op}` with their app token (the SDK wraps this). The host checks the manifest declares it and a grant exists.

| id | constraints | ops | granted |
| --- | --- | --- | --- |
| `storage.kv` | — (namespaced per app × scope) | get, set, delete, list | automatically |
| `host.fs` | `roots` (paths, `${workspace}` for the workspace folder), `mode` r/rw | read, write, list, stat, mkdir, remove, watch | install review |
| `host.pty` | — | spawn, write, resize, kill, list (data over WS `/api/v1/ws/pty/{id}`) | install review |
| `host.process` | `commands` allowlist | run (bounded output, timeout) | install review |
| `net.fetch` | `hosts` allowlist (`*.example.com`) | request (method, url, headers, body) | install review |
| `host.webview` | — | create, navigate, setBounds, show, hide, back, forward, reload, close, eval (own pages only), find, events | install review; desktop only |
| `vault` | — | list (metadata), fill (into own webview; only into a page on the login's site or a subdomain of it), use (host-internal: `Actor::System` only; apps get `forbidden`) | declared + accepted at install, then a `credential` request **per use** of `list`/`fill` by an app or agent, unless an explicit allow rule (`cap:vault.<op>`) or an earlier `allow_always` on such a request (grant `grantedBy: "request"`) covers it; a deny rule blocks it |
| `model` | — | complete (streaming), models | install review |
| `actions.invoke` | — | invoke (another app's action; target's rules apply) | install review |
| `notify` | — | island, toast, badge | automatically |
| `portal.api` | — | request (proxied to a connected portal as the user) | first-party Portal app only, or by admin rule |
| `shell.views` | — | open, move, close (own views or any if granted) | automatically for own views |
| `activity.read` | — | list | install review |
| `browser.data` | — | history.*, bookmarks.*, downloads.* | first-party Browser app |

Grants (JSON is camelCase): `{ id, appId, capability, constraints, scope, decision: "allow"|"deny", grantedBy, createdAt, expiresAt? }`.

### 3.1 `host.webview` ops (desktop; implemented by `mini-desktop`)

| op | args | result |
| --- | --- | --- |
| `create` | `{url, bounds:{x,y,w,h}, private?, agent?, viewInstance}` (bounds in window CSS px, from the app's `rect`) | `{id}` |
| `navigate` | `{id, url}` | `{}` |
| `setBounds` | `{id, bounds}` | `{}` |
| `show` / `hide` | `{id}` | `{}` |
| `back` / `forward` / `reload` / `stop` | `{id}` | `{}` |
| `close` | `{id}` | `{}` |
| `eval` | `{id, script}` (expression; result must be JSON-serializable) | `{result}` |
| `find` | `{id, text, backwards?}` | `{found}` |
| `fillCredentials` | `{id, username, password, appId, site}` (host-internal: only `Actor::System` via `vault/fill`; `appId` must own webview `id`; the page's host must be `site`'s host or a subdomain of it, else `forbidden`) | `{filled}` |
| `zoom` | `{id, factor}` | `{}` |
| `list` | `{}` | `{webviews:[{id, url, title, loading}]}` |

Events on the events socket: `{type:"webview.event", appId, id, event:"navigated"|"title"|"loading"|"loaded"|"newWindow"|"download"|"closed", url?, title?}`. Webviews are owned by the creating app instance and closed with it. Private webviews use a non-persistent data store; agent webviews use a separate persistent store from personal ones.

### 3.2 Agent actor for the agent app

An app that declares `{ "id": "actions.invoke", "as": "agent" }` (only allowed for apps whose grant was approved by the person at install, with the review text "can act as your agent") may pass `task` (the run id) on `actions.invoke/invoke` and on `POST /api/v1/actions/invoke`; the host then uses `Actor::Agent { runId: task, appId }`, so rules, Ask/Full/Read mode and requests apply as for an agent. Without `as: "agent"`, calls are `Actor::App`.

## 4. Actors, invocation and requests

```jsonc
// POST /api/v1/actions/invoke
{ "action": "notes.create.v1", "input": { "text": "hi" }, "context": { "workspace": "local:w_1" }, "task": "run_42" }
// 200
{ "status": "ok", "output": { "id": "n_9" }, "invocation": "inv_…" }
// 202 when a person must decide
{ "status": "pending", "request": "req_…", "expiresAt": 1730000000000 }
// 403
{ "status": "denied", "error": { "code": "denied_by_rule", "message": "…" } }
```

Actor comes from the token: shell token → `user`; app token → `app:<id>`; agent run token (minted by the Agent app's worker per run) → `agent:<run>` acting for the user; external agent token → `external:<agentId>`; CLI token → `user` unless `--as-agent`.

A **request** (A3) is `{ id, kind, actor, appId?, action?, capability?, summary, detail, risk: low|medium|high, status: pending|allowed|denied|expired, decision?, limits, task?, createdAt, expiresAt, decidedBy?, decidedAt?, routedTo: "user"|"org:<id>" }`. Kinds: `action`, `capability`, `credential`, `agent_connect`, `install`, `update`. Decisions: `allow_once`, `allow_task` (until the task/run ends; without a task it acts as `allow_once`), `allow_always` (creates a rule, or a grant for an app's capability request), `deny`. `limits` `{expiresInMs?, where?: "site"|"any"}` narrows an `allow_always` result only (HOST_API `decide`). For `agent_connect` the shell's "Allow" is `allow_always`; `deny` marks the pending agent `denied`. Invocations waiting on a request resume when it is decided (long-poll `GET /api/v1/requests/{id}/wait`).

An `allow_once` decision covers one call with **exactly the input the person saw**: the request stores a SHA-256 of the input's canonical JSON (keys sorted), and a later call only uses the approval if its input hashes the same. Using it is compare-and-set, so concurrent callers cannot both use one approval. `allow_task` covers the action for any input within its task.

For callers other than the person (apps, agents, external agents), `context` on an invocation or capability call is used only if it names a context the person has (a local workspace, or a workspace/project in a connected account's tree); anything else is ignored and the active context is used. The host fills `account`/`org` from the tree, so org rules apply whenever the context is in that org.

Input: an agent or external agent may only pass keys the action's input schema declares (unless the schema sets `additionalProperties`); apps may not pass undeclared `url`, `href`, `path`, `cwd`, `domain`, `host`. The "where" a rule matches is taken only from a declared property among those keys (in that order of preference), never from an extra field.

**Rules** (A7): `{ id, actorKind: user|agent|external|any, actionPattern ("terminal.*", or "cap:<capability>.<op>"), where (domain/path or "*"), decision: allow|ask|deny, scope?, source: "local"|"org:<id>", createdAt }`. Org rules are locked in the UI.

## 5. Bridge (app UI ⇄ shell ⇄ host)

1. Shell loads `GET /apps/{appId}/{version}/ui/index.html?view={viewId}&instance={iid}` in a sandboxed iframe.
2. App SDK posts `{ "mini": 1, "type": "hello" }` to `window.parent`.
3. Shell answers `{ "mini": 1, "type": "init", "hostUrl", "token", "app": {id, version}, "view": {id, instance, slot}, "context": {...}, "theme": "light"|"dark", "settings": {...} }`.
4. The app then calls the host directly over HTTP/WS with `Authorization: Bearer <token>` (CORS allows origin `null`).

Shell-mediated messages (app → shell). The shell validates every message (source window, `"mini": 1`, field types and lengths: title 200, text 500, id 200, ≤ 30 menu items) and silently drops anything invalid.

| message | fields | shell does |
| --- | --- | --- |
| `hello` | `id?` | answers `init` |
| `setTitle` | `title`, `subtitle?` | pane title |
| `island` | `state`, `text`, `progress?` | topbar island entry for the app (`rest` clears it) |
| `openView` | `app?`, `view`, `slot?`, `params?` | opens a view; `app: "core"` opens a Mini page (`settings`, `library`, …) with no grant; another app goes through `POST /api/v1/views/open` with the app's token |
| `toast` | `text`, `action?` | toast; `action` is the button label, and a click sends the app `command toast.action {action}` |
| `focus` | | focuses the view |
| `requestRect` | `id?` | sends `rect`, then keeps sending it on layout changes |
| `contextMenu` | `id?`, `items:[{id?, label?, icon?, danger?, disabled?, separator?}]`, `x?`, `y?` | shows a menu at `x,y` (iframe coordinates, default 24,24). With an `id`, the shell answers `commandResult {re: <id>, output: {selected: <item id> \| null}}` (item id defaults to its index; `null` = dismissed) |
| `commandResult` | `re`, `output?`, `error?{code, message}` | reply to a shell → app `command` |

Shell → app: `init` (reply to `hello`), `theme`, `context` (on switch), `visibility {visible}`, `rect {x,y,w,h}` (iframe rect in window coordinates), `settings`, `slot {slot}`, `token {token}`, `command {name, args, task?}`. `command` is used for: UI-handled actions (`name` = the action id, `args` = input; the app replies `commandResult {re, output | error}`, see `POST /api/v1/actions/ui-result` for the host side); `toast.action {action}`; and the palette hand-off to the agent app (`name: "palette.ask"`, `args: {text}`, sent only when the agent view is already running; a newly opened agent view instead gets `init.view.params = {prompt, source: "palette"}`). A `slot` message for slot changes is not implemented (the iframe keeps its first `init.view.slot`).

`slot {slot}` and `token {token}` keep an iframe that is not reloaded up to date. When a person drags a view to another slot the iframe keeps running (its pane id is stable), so the shell sends `slot` with the new slot (`pane`, `dock`, `sidebar-panel`, `full-page`, `window`) after every move; `init.view.slot` is only the slot at start. App tokens last 24 h: the shell mints a new one about an hour before the old one expires and pushes it as `token`; the app should use it for later calls and reconnects. Both messages are additive: an app that ignores them keeps working until its token expires.

`command` for a UI-handled action also carries `task` (the agent run id, when the caller is an agent run) beside `args`, so the app can tie the action to a run. A manifest may name the view that answers a UI action with `ActionDef.view` (a view id, only for `handler: "ui"`). The shell asks open frames of the app best-first (that view, then the main view `views[0]`, and sidebar-panel frames last); a frame without a handler answers `commandResult` with `error.code = "not_found"` and the shell asks the next one. Only when none handled it does the shell mount the handler view hidden.

Every message carries `"mini": 1` and an optional `"id"`; replies carry `"re": id`.

## 6. Worker (`worker.js`, headless)

```js
// worker.js — runs in the host's QuickJS runtime
export default {
  async "notes.create.v1"(input, ctx) {
    const list = (await ctx.cap("storage.kv", "get", { key: "notes" })).value ?? [];
    const id = "n_" + Date.now();
    list.push({ id, text: input.text, at: Date.now() });
    await ctx.cap("storage.kv", "set", { key: "notes", value: list });
    ctx.log("created", id);
    return { id };
  },
};
```

`ctx`: `{ actor, context, task, cap(capability, op, args) → Promise, invoke(action, input) → Promise, log(...), settings }`. `ctx.settings` is the person's saved app settings merged over the manifest defaults (`secret` settings included; see `HostEnv::app_settings`), read when the call starts. Limits: 30 s per call (configurable per action up to 10 min), 64 MB heap, no direct network or filesystem — only through `ctx.cap`. Long-running work (agent runs) uses `ctx.cap("notify", …)` for progress and stores state in `storage.kv`.

`ctx.cap` passes capability results through unchanged (`storage.kv/get` → `{value}`, not the bare value). A streaming op (e.g. `model/complete`) resolves to an **array of chunks**. Host errors reject with an `Error` carrying `code` (a § 8 code) and `detail`. `ctx.invoke` resolves to the action's output; a denial rejects with the error `code`; if the person has not decided within the call's remaining time (waits at most 120 s) it rejects with `code: "timeout"` and `detail.request` (the request id, for `actions.invoke/wait`).

## 7. Events (WebSocket `GET /api/v1/events`)

Server → client JSON: `{ "type": "...", "at": ms, ...payload }`.

| type | payload | notes |
| --- | --- | --- |
| `hello` | `{actor}` | first frame, every client |
| `events.lagged` | `{missed}` | the client fell behind; refetch state |
| `context.changed` | `{context}` | active context switched or its workspace was deleted |
| `contexts.changed` | `{workspace, deleted?}` | local workspaces changed |
| `apps.changed` | `{appId, change: installed\|uninstalled\|enabled\|disabled\|stopped}` | `stopped` after `POST /api/v1/apps/{id}/stop` |
| `install.review` | `{review}` | an install needs review (also when started from the CLI) |
| `app.settings` | `{appId, settings}` | app-scoped |
| `settings.changed` | `{keys}` | core settings |
| `models.changed` | `{provider, deleted?}` | |
| `rules.changed` | `{rule}` | |
| `vault.status` | `{locked}` | |
| `catalog.changed` | `{workspace, installed, suggested}` | |
| `portal.status` | `{account, portalUrl?, status: online\|offline\|signed_out\|removed}` | |
| `request.created` · `request.decided` | `{request}` | |
| `activity.appended` | `{activity}` | |
| `view.open` | `{appId, version, viewId, slot, params, by}`; for `appId: "core"`: `{appId, viewId, params, by}` | `slot: "window"` makes the shell open a pop-out window `/?pop=<appId>/<viewId>&params=<json>`: works in `mini serve` (any browser); the desktop shell's `window.open` is not handled yet (needs code in `mini-desktop`) |
| `action.ui_invoke` | `{invocation, appId, action, input, actor, context, task?, view?}` | app-scoped; answer with `POST /api/v1/actions/ui-result` |
| `island` | `{appId, state, text, progress}` | from `notify/island`. The host takes any `state` of 1–32 chars and `progress` as a fraction 0..1 (or null). The shell understands `needs`, `listening`, `working`, `done`, `admin`, `rest` (clears the app's entry) plus a few aliases (`running`, `complete`, `idle` …); anything else shows as `working`. The shell also accepts `progress` as a percent (> 1) or `{done, total}` |
| `toast` | `{appId, text, action}` | from `notify/toast`; `action` is the button label or null. The shell also understands `undo: {action, input?}` (a click invokes that action) and `view: {appId, viewId?, slot?, params?}` (a click opens it), but no host path sets them today |
| `badge` | `{appId, count}` | also persisted in kv `core:badges`/`<appId>` |
| `pty.exit` | `{id, exitCode}` | |
| `sessions.changed` | `{appId?}` | a terminal started or ended: refetch `GET /api/v1/sessions` |
| `webview.event` | § 3.1 | desktop only, app-scoped |

Not emitted by the host today: `view.move`, `view.close`, `run.updated`.

Visibility: the shell and CLI tokens get every event; an app token (or agent run) gets events tagged with its own `appId` (`island`, `toast`, `badge`, `app.settings`, `action.ui_invoke`, `webview.event`), `context.changed`, and request events whose actor is that app or its runs; an external agent gets `context.changed`, `apps.changed` and its own request events.

## 8. Errors

`{ "error": { "code": "...", "message": "...", "detail"?: {} } }` with codes: `unauthenticated`, `forbidden`, `not_found`, `invalid_input`, `capability_not_declared`, `capability_not_granted`, `denied_by_rule`, `request_expired`, `request_denied`, `conflict`, `unsupported_role`, `worker_error`, `timeout`, `upstream_error`, `internal`.
