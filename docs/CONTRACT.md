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
| `vault` | — | list (metadata), fill (into own webview), use (host-internal: `Actor::System` only; apps get `forbidden`) | per use request unless rule |
| `model` | — | complete (streaming), models | install review |
| `actions.invoke` | — | invoke (another app's action; target's rules apply) | install review |
| `notify` | — | island, toast, badge | automatically |
| `portal.api` | — | request (proxied to a connected portal as the user) | first-party Portal app only, or by admin rule |
| `shell.views` | — | open, move, close (own views or any if granted) | automatically for own views |
| `activity.read` | — | list | install review |
| `browser.data` | — | history.*, bookmarks.*, downloads.* | first-party Browser app |

Grants: `{ id, app_id, capability, constraints, scope, decision: "allow"|"deny", granted_by, created_at, expires_at? }`.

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
| `fillCredentials` | `{id, username, password, appId}` (host-internal: only `Actor::System` via `vault/fill`; `appId` must own webview `id`) | `{filled}` |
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

A **request** (A3) is `{ id, kind, actor, action?, capability?, summary, detail, risk: low|medium|high, status: pending|allowed|denied|expired, decision?, limits?, created_at, expires_at, decided_by, routed_to: "user"|"org:<id>" }`. Kinds: `action`, `capability`, `credential`, `agent.connect`, `install`, `update`. Decisions: `allow_once`, `allow_task` (until the task/run ends), `allow_always` (creates a rule), `deny`. Invocations waiting on a request resume when it is decided (long-poll `GET /api/v1/requests/{id}/wait`).

**Rules** (A7): `{ id, actor_kind: user|agent|external|any, action_pattern ("terminal.*"), where (domain/path or "*"), decision: allow|ask|deny, scope, source: "local"|"org" }`. Org rules are locked in the UI.

## 5. Bridge (app UI ⇄ shell ⇄ host)

1. Shell loads `GET /apps/{appId}/{version}/ui/index.html?view={viewId}&instance={iid}` in a sandboxed iframe.
2. App SDK posts `{ "mini": 1, "type": "hello" }` to `window.parent`.
3. Shell answers `{ "mini": 1, "type": "init", "hostUrl", "token", "app": {id, version}, "view": {id, instance, slot}, "context": {...}, "theme": "light"|"dark", "settings": {...} }`.
4. The app then calls the host directly over HTTP/WS with `Authorization: Bearer <token>` (CORS allows origin `null`).

Shell-mediated messages (app → shell): `setTitle {title, subtitle}`, `island {state, text, progress?}`, `openView {app?, view, slot?, params?}`, `toast {text, action?}`, `focus`, `requestRect` (for webview placement), `contextMenu {items}`. Shell → app: `theme`, `context` (on switch), `visibility {visible}`, `rect {x,y,w,h}` (iframe rect in window coordinates), `settings`, `command {name, args}`.

Every message carries `"mini": 1` and an optional `"id"`; replies carry `"re": id`.

## 6. Worker (`worker.js`, headless)

```js
// worker.js — runs in the host's QuickJS runtime
export default {
  async "notes.create.v1"(input, ctx) {
    const list = (await ctx.cap("storage.kv", "get", { key: "notes" })) ?? [];
    const id = "n_" + Date.now();
    list.push({ id, text: input.text, at: Date.now() });
    await ctx.cap("storage.kv", "set", { key: "notes", value: list });
    ctx.log("created", id);
    return { id };
  },
};
```

`ctx`: `{ actor, context, task, cap(capability, op, args) → Promise, invoke(action, input) → Promise, log(...), settings }`. Limits: 30 s per call (configurable per action up to 10 min), 64 MB heap, no direct network or filesystem — only through `ctx.cap`. Long-running work (agent runs) uses `ctx.cap("notify", …)` for progress and stores state in `storage.kv`.

## 7. Events (WebSocket `GET /api/v1/events`)

Server → client JSON: `{ "type": "...", "at": ms, ...payload }`. Types: `context.changed`, `apps.changed`, `request.created`, `request.decided`, `activity.appended`, `island` `{appId, state, text, progress}`, `toast`, `badge` `{appId, count}` (also persisted in kv `core:badges`/`<appId>`), `run.updated`, `pty.exit`, `webview.event`, `catalog.changed`, `portal.status`. Clients receive events for their actor's visibility (apps only get their own island/toast echoes and `context.changed`).

## 8. Errors

`{ "error": { "code": "...", "message": "...", "detail"?: {} } }` with codes: `unauthenticated`, `forbidden`, `not_found`, `invalid_input`, `capability_not_declared`, `capability_not_granted`, `denied_by_rule`, `request_expired`, `request_denied`, `conflict`, `unsupported_role`, `worker_error`, `timeout`, `upstream_error`, `internal`.
