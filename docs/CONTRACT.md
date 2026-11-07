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
| `model` | — | complete (streaming), models, transcribe | install review |
| `actions.invoke` | — | invoke (another app's action; target's rules apply) | install review |
| `notify` | — | island, toast, badge | automatically |
| `portal.api` | — | request (proxied to a connected portal as the user) | first-party Portal app only, or by admin rule |
| `shell.views` | — | open, move, close (own views or any if granted) | automatically for own views |
| `activity.read` | — | list | install review |
| `shell.sidebar` | — (entries per app × workspace, at most 500) | set, upsert, remove, list (§ 3.4) | automatically once declared |
| `browser.data` | — | history.*, bookmarks.*, downloads.* | first-party Browser app |
| `schedule` | — (the app's own `handler: "worker"` actions only; entries per app × workspace) | set, list, remove (§ 3.3) | automatically. Served by the host; until `CAPABILITIES` in `mini-contract` lists it (CR RC2) apps call it without declaring it, and only from their views (`POST /api/v1/cap/schedule/{op}` with the app token) |

Grants (JSON is camelCase): `{ id, appId, capability, constraints, scope, decision: "allow"|"deny", grantedBy, createdAt, expiresAt? }`.

### 3.0 `model/transcribe` (speech to text)

`model/transcribe {audio, mime, language?, provider?, model?}` → `{text}`. Side effect `external` (the person's voice leaves the device for the chosen provider), so agents are asked before using it.

| arg | meaning |
| --- | --- |
| `audio` | the recording, base64 (standard alphabet). Empty is `invalid_input`; **more than 25 MB decoded is `invalid_input`** with `detail.maxBytes` |
| `mime` | media type of the recording: `audio/*` (`audio/webm`, `audio/ogg`, `audio/mp4`, `audio/wav`, `audio/mpeg`, `audio/flac` …) or `video/webm`, `video/mp4`, `video/ogg`, `application/ogg`. Parameters such as `;codecs=opus` are ignored. Anything else is `invalid_input` |
| `language?` | a language code (`en`, `en-IN`, `de_DE`); the primary subtag is sent. Omitted or `auto`: the provider detects it |
| `provider?` | id of a configured provider; it must be `openai` or `openai_compatible` (`invalid_input` for other kinds, `not_found` for an unknown id) |
| `model?` | speech model name; default below |

The host posts `multipart/form-data` (`file`, `model`, `response_format=json`, `language?`) to `{baseUrl}/audio/transcriptions` with the provider's key as a bearer token (none for a keyless local server), so it works with OpenAI and with local servers that copy the OpenAI audio API (whisper.cpp server, faster-whisper-server, LocalAI …). The answer's `text` is returned trimmed; a plain-text body is accepted too.

Provider choice when `provider` is absent: the `transcribe` entry of `/models/routing` (`"<provider>/<model>"`, `{provider, model}` or a plain model name), else the default provider if it can transcribe, else the first provider (in list order) that can: an `openai` one, or an `openai_compatible` one that lists a speech model (a model id containing `whisper`, `transcribe`, `speech`, `stt`, `parakeet`, `canary` or `voxtral`). A chat-only OpenAI-compatible server is never picked by itself; name it with `provider` to force it. Model choice: `model`, else the routing entry's model, else the provider's first speech model, else `whisper-1` for OpenAI, else the provider's first model. With nothing usable the call fails with `not_found` and a message saying to set up a voice model in Settings › Models; an upstream refusal is `upstream_error` (with `detail {provider, status}`). Keys never appear in a result or an error.

Limits: HTTP callers are also bound by the host's JSON body limit (2 MB, about 1.5 MB of audio, CR V4); the 25 MB check is the operation's own.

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

### 3.3 `schedule` (routines; implemented in `mini-host/src/schedule.rs`)

An app schedules one of its **own worker actions**. While Mini runs, the host wakes at each minute boundary (never more than once a minute; when nothing is due it reads one row) and invokes due entries through the normal dispatcher as `Actor::App {appId}` in the context the entry was set in, so rules and approvals apply (a run that raises a request waits up to 10 min). Every run is written to activity as `schedule.run` (`result` `ok` | `pending` | `denied` | `error`, `detail {schedule, label, scheduledFor, durationMs, invocation, error, request}`) and emits the app-scoped event `schedule.fired {id, status, at}`. A run that is still going when the next one is due is skipped (logged). Missed runs while Mini was closed fire once at the next tick. An entry whose app was uninstalled or whose workspace was deleted is removed at its next due time (`schedule.removed`). Stored in the host kv (`core:schedule`).

| op | args | result |
| --- | --- | --- |
| `set` | `{id, action, input?, label?, enabled?, tzOffsetMinutes?}` plus exactly one of `every` (minutes as a number, or `"15m"`/`"2h"`/`"1d"`; 1 min–7 days), `daily: "HH:MM"` (with `days: [0–6]`, 0 = Sunday, or `weekdays: true`), `cron: "m h dom mon dow"` (cron-lite: `*`, lists, ranges, `/step`; day-of-month and day-of-week are OR-ed when both are set). `id` 1–64 of `A-Za-z0-9._-:`; `input` an object ≤ 64 KB; `tzOffsetMinutes` minutes east of UTC (−840…840) for `daily`/`cron` (DST moves a run until the app sets it again). Max 50 per app × workspace. Upserts and keeps `runs`/`last*` | `{schedule}` |
| `list` | `{}` | `{schedules: [schedule]}` sorted by `nextAt` |
| `remove` | `{id}` | `{removed}` |

`schedule`: `{id, appId, workspace, context, label?, spec: {kind: "every", minutes} \| {kind: "daily", at, days} \| {kind: "cron", expr}, describe, tzOffsetMinutes, action, input, enabled, createdAt, updatedAt, nextAt, lastAt, lastStatus, lastError, lastInvocation, runs}` (`nextAt` is null when disabled). Errors: `invalid_input` (another app's action, a UI action, a bad spec), `forbidden` (not an app token, or not the app itself), `not_found` (unknown op).

### 3.4 `shell.sidebar` (items an app shows in Mini's sidebar)

The sidebar is core: Mini draws it in the layout the person picked (Arc-style list, Day, Stacks …). Apps only publish **entries**; they never draw into the sidebar. The host keeps each app's entries per workspace (persisted, so tabs show before the app's view has loaded) and emits `sidebar.changed {appId, workspace}` to the shell.

| op | args | result |
| --- | --- | --- |
| `set` | `{entries: Entry[]}`: replaces all of this app's entries in the current workspace | `{count}` |
| `upsert` | `{entries: Entry[]}` (merged by `id`) | `{count}` |
| `remove` | `{ids: string[]}` | `{count}` |
| `list` | — | `{entries}` (own entries only) |

```ts
type Entry = {
  id: string;                       // unique within the app
  kind: "tab" | "task" | "session" | "chat" | "run" | "item";
  title: string; subtitle?: string;
  icon?: string;                    // data: URL (SVG/PNG, ≤ 8 KB) or a path inside the app's package
  url?: string;                     // tabs: the page URL (shown as the domain)
  group?: { id: string; title: string; color?: string };   // Arc folder / Stacks pile
  parentId?: string;                // opener (lineage); agent tabs nest under their chat
  pinned?: boolean;
  openedAt?: number; lastActiveAt?: number;                // ms; Day places entries on its time spine
  snoozedUntil?: number;            // hidden until then; Day's "Later" section
  state?: { active?: boolean; loading?: boolean; audible?: boolean; agent?: boolean; unread?: boolean; badge?: number | string };
  thumbnail?: string;               // data: URL ≤ 64 KB (Stacks piles)
  order?: number;
  actions?: { id: string; label: string; destructive?: boolean }[];   // context menu
};
```

What the person does in the sidebar reaches the app as a `command` (§ 5) on its best frame; the shell opens the app's main view first if none is open: `sidebar.activate {id}`, `sidebar.close {id}`, `sidebar.snooze {id, until}`, `sidebar.move {id, groupId?, order?}`, `sidebar.action {id, action}`. Apps answer with `commandResult` like any command.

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

Shell → app: `init` (reply to `hello`), `theme`, `context` (on switch), `visibility {visible}`, `rect {x,y,w,h}` (iframe rect in window coordinates), `settings`, `slot {slot}`, `token {token}`, `command {name, args, task?}`. `command` is used for: UI-handled actions (`name` = the action id, `args` = input; the app replies `commandResult {re, output | error}`, see `POST /api/v1/actions/ui-result` for the host side); `toast.action {action}`; `view.params` (see below); and the palette hand-off to the agent app (`name: "palette.ask"`, `args: {text}`, sent only when the agent view is already running; a newly opened agent view instead gets `init.view.params = {prompt, source: "palette"}`). A `slot` message for slot changes is not implemented (the iframe keeps its first `init.view.slot`).

`slot {slot}` and `token {token}` keep an iframe that is not reloaded up to date. When a person drags a view to another slot the iframe keeps running (its pane id is stable), so the shell sends `slot` with the new slot (`pane`, `dock`, `sidebar-panel`, `full-page`, `window`) after every move; `init.view.slot` is only the slot at start. App tokens last 24 h: the shell mints a new one about an hour before the old one expires and pushes it as `token`; the app should use it for later calls and reconnects. Both messages are additive: an app that ignores them keeps working until its token expires.

`command` for a UI-handled action also carries `task` (the agent run id, when the caller is an agent run) beside `args`, so the app can tie the action to a run. A manifest may name the view that answers a UI action with `ActionDef.view` (a view id, only for `handler: "ui"`). The shell asks open frames of the app best-first (that view, then the main view `views[0]`, and sidebar-panel frames last); a frame without a handler answers `commandResult` with `error.code = "not_found"` and the shell asks the next one. Only when none handled it does the shell mount the handler view hidden.

Every message carries `"mini": 1` and an optional `"id"`; replies carry `"re": id`.

**`view.params`.** `openView` (an app's message, `POST /api/v1/views/open`, the palette, a `view.open` event) for a view that is already open in the same slot re-focuses it. A running iframe read `init.view.params` once, so the shell also posts it `{mini:1, type:"command", name:"view.params", args}` whenever the open carried `params`, even when they are unchanged (a second hand-off is a new hand-off). `args.params` is the full params value; when the params are an object their own fields are also spread into `args` (`args.recipeId`, `args.params.recipeId`). A frame that has not answered `hello` yet gets nothing: its `init` carries the latest params. No `commandResult` is expected.

### Pop-ups over native pages (desktop)

Pages shown with `host.webview` are native views drawn **above** the shell's own HTML, so anything the shell pops up (menus, the palette, dialogs, sheets, the voice stage) would be hidden behind them. While any such overlay is open, the shell *occludes* native pages: it posts IPC `{type:"occlude", on:true, nonce}` to the desktop; the desktop snapshots every visible page, hands the snapshots to the shell (`window.__MINI_SHELL__.occlusion({pages:[{id, x, y, w, h, png}]})`, rects in CSS pixels of the shell), waits for the shell to paint them in place, then hides the native views. `{type:"occlude", on:false}` shows the native views again and the shell removes the snapshots. Shell code takes part only through `ui/shell/src/state/occlusion.ts` (`occlude(reason)` returns a release function); apps do nothing.

### Microphone (`device.microphone`)

App frames have an opaque origin, so Chrome refuses `getUserMedia` inside them. The shell page records on the app's behalf. Every message carries `mini: 1`; app → shell messages carry an `id`, and every answer carries `re: <id>`.

| app → shell | fields | shell does |
| --- | --- | --- |
| `mic.start` | `id`, `deviceId?`, `maxMs?` | records until `mic.stop`, `mic.cancel` or `maxMs` (default and cap 120 000 ms, minimum 500) |
| `mic.stop` | `id` | ends the recording and sends the clip |
| `mic.cancel` | `id` | throws the recording away, no answer |
| `mic.devices` | `id` | lists audio inputs |

| shell → app | fields | when |
| --- | --- | --- |
| `mic.pending` | `re` | at once for `mic.start` and `mic.devices`, so the app can tell a slow permission prompt from a shell that has no bridge |
| `mic.started` | `re`, `mime` | recording; then unsolicited `mic.level` |
| `mic.level` | `value` (raw RMS 0..1) | about 25 a second while recording |
| `mic.clip` | `re`, `mime`, `audio` (base64), `durationMs`, `peak`, `reason` | once, after `mic.stop` (`stop`), at `maxMs` (`max`), when the window went to the background (`hidden`) or the person pressed the indicator (`user`) |
| `mic.devices` | `re`, `devices: [{id, label}]` | answer to `mic.devices` |
| `mic.error` | `re`, `name`, `message` | `name` is a DOMException name: `NotAllowedError` (no `device.microphone` declared or no Allow grant, the view is hidden, the window is in the background, or the person said no in the browser), `NotReadableError` (the microphone is already in use), `NotFoundError`, `AbortError` (the app was stopped, disabled or removed while recording) … |

Rules the shell enforces:

* Only an app whose manifest declares `device.microphone` **and** holds a live Allow grant for it is served (the grant is read from `GET /api/v1/apps/{id}` on every `mic.start` and `mic.devices`, so revoking it takes effect at the next use). Others get `mic.pending` then `mic.error NotAllowedError`.
* One recording at a time, in the whole shell. A second `mic.start` gets `NotReadableError`.
* Audio and levels go only to the frame that started the recording. `mic.stop`/`mic.cancel` from any other frame, or with another `id`, are ignored.
* While recording the island shows a red "Mic in use" indicator (press it to stop; the app receives `mic.clip` with `reason: "user"`).
* The shell lets go of the microphone when the frame unmounts, is reloaded (a new `hello` from the same window), or its app is stopped, disabled or uninstalled (`apps.changed`; the app gets `mic.error AbortError`), and when the window goes to the background (the clip so far is delivered, `reason: "hidden"`). A hidden frame (mounted only to answer a UI action) cannot start a recording.
* The recording is WebM/Opus where the browser supports it (`mime` says what it is).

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
