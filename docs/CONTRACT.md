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
  "minHost": "0.1.0",
  "skills": "skills/"                    // optional folder of SKILL.md skills for the Agent, see § 3.9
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
| `host.service` | `commands` allowlist (names on `PATH`, absolute paths, or `${dataDir}/…`) | start, stop, status, probe (§ 3.5); loopback proxy `/api/v1/service/{appId}/{id}/…` | install review |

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

#### 3.1.1 Automation, prompts and inspection ops (v2, frozen 2026-11-07 for Wave 7)

Every engine (the built-in `system` engine on each platform and engine packs) implements these with the same shapes. What an engine can do is reported in `/api/v1/engines` as `features.automation: {snapshot, trustedInput, frames, console, network: "full"|"timing"|false, dialogs, permissions, auth, fileChooser, inspect, isolatedWorld}` (booleans unless noted). An op an engine cannot do returns error code `unsupported`; it never fakes success.

**Isolation.** `snapshot`, `input` (script path), `console`/`network` hooks and the overlay run in an isolated script world where the engine has one (macOS `WKContentWorld`, WebKitGTK script world, WebView2/CDP `Page.createIsolatedWorld`), so page scripts cannot see or alter them. `eval` stays in the page world. Hooks that must observe the page world (console, XHR/fetch) are installed at document start and report to the isolated side only.

**Refs.** A ref is an opaque string from the latest `snapshot` of that page. It stays valid until its frame's document changes; using a ref from an older document returns `stale_ref`, an unknown ref returns `not_found`. Callers re-snapshot on either.

| op | args | result |
| --- | --- | --- |
| `snapshot` | `{id, frameId?, maxNodes? (default 2000, max 10000), includeHidden?: false, bounds?: false}` | `{url, title, documentId, frames:[{frameId, parentId?, url, origin, crossOrigin}], nodes:[{ref, role, name, value?, checked?, selected?, expanded?, disabled?, focused?, required?, level?, href?, placeholder?, children?: [ref], bounds?: {x,y,w,h}}], truncated}` — accessibility-style tree in document order; roles are ARIA roles (implicit roles resolved); `name` is the accessible name, trimmed to 200 chars; password fields never include `value`; cross-origin frames are included where the engine can reach them, else listed in `frames` only |
| `input` | `{id, action, ref? \| point?: {x,y}, text?, key?, values?: [string], delta?: {x,y}, to?: {ref? \| point?}, modifiers?: ["Shift"\|"Control"\|"Alt"\|"Meta"], clear?: boolean}` where `action` ∈ `click` `dblclick` `rightclick` `hover` `focus` `type` `fill` `press` `select` `check` `uncheck` `scroll` `drag` | `{trusted, navigated?}` — `point` is in viewport CSS px; `ref` targets are scrolled into view first; `type` sends key events per character, `fill` sets the value and fires `input`/`change` (React-safe native setter), `press` takes a key or chord such as `"Enter"`, `"Control+a"`; `trusted: true` when native OS/CDP input was used (event `isTrusted` on the page), `false` for the script fallback; works on hidden pages (background tabs) — trusted where the engine can deliver native input to a hidden view, otherwise the script fallback |
| `frames` | `{id}` | `{frames:[{frameId, parentId?, url, origin, name?, crossOrigin}]}` |
| `console` | `{id, since?: seq, levels?: ["error"\|"warning"\|"info"\|"log"\|"debug"], limit? (default 100)}` | `{entries:[{seq, level, text, source?, line?, ts}], next}` — ring buffer of 500 entries per page, kept across navigations, cleared on `close`; text trimmed to 2000 chars |
| `network` | `{id, since?: seq, limit? (default 100)}` | `{entries:[{seq, method, url, status?, type, ms?, bytes?, ts, failed?}], next, complete}` — ring buffer of 500; `complete: false` when only resource timing is available (no status/method for subresources) |
| `capture` | `{id, area?: "viewport" \| "fullPage" \| {x,y,w,h} \| {ref}, format?: "png"\|"jpeg", quality?}` | `{mime, data (base64), width, height, scale}` (existing op; `area` added, default `"viewport"`) |
| `answerDialog` | `{id, requestId, accept, text?}` | `{}` |
| `answerPermission` | `{id, requestId, allow, remember?: boolean}` | `{}` — `remember` stores the decision for the origin in the page's data store scope (personal / agent / private = this session only) |
| `answerAuth` | `{id, requestId, username?, password?, cancel?: boolean}` | `{}` — the password is passed to the engine and never logged or echoed in events |
| `answerFileChooser` | `{id, requestId, pick?: true, cancel?: true}` | `{picked: number}` — `pick` shows the operating system's open dialog to the person (in the page's window) and hands the chosen files straight to the page; the app never sees paths, and an agent cannot choose files (agent file upload is a later, approval-gated op) |
| `inspect` | `{id}` | `{}` — opens the engine's web inspector for that page (devtools window) |
| `overlay` | `{id, cursor?: {x,y}, highlight?: ref, label?: string, frame?: "agent"\|"person"\|null, clear?: true}` | `{}` — draws Mini's see-and-steer layer on the page from the isolated world: an agent cursor, an element highlight with an optional label, and a thin coloured frame around the viewport while the agent drives; it ignores pointer events and is removed on navigation or `clear` |
| `setStorePolicy` | `{store: "personal"\|"agent", thirdPartyCookies: "allow"\|"block"}` | `{}` — also accepted as `thirdPartyCookies` on `create`; default from the setting `browser.thirdPartyCookies` (`"block"`) |

New `webview.event` kinds (same envelope, app-scoped):

- `dialog {requestId, kind: "alert"|"confirm"|"prompt"|"beforeunload", message, defaultText?}` — the page is paused until `answerDialog`; unanswered after 60 s it is dismissed (`accept: false`).
- `permission {requestId, origin, permission: "camera"|"microphone"|"geolocation"|"notifications"|"clipboard-read"|"midi"|"screen"}` — unanswered after 60 s it is denied. Remembered decisions are applied by the engine without an event.
- `authRequest {requestId, host, realm?, scheme: "basic"|"digest"|"ntlm"|"negotiate"|"other", isProxy}` — unanswered after 120 s it is cancelled.
- `fileChooser {requestId, multiple, accept: [string]}` — unanswered after 120 s it is cancelled.
- `console {seq, level}` — only for `error` level, rate-limited to 1 event per second per page (the full log is read with `console`).

`input` is shared with § 3.6: a request with `events` is off-screen frame forwarding (engine packs), a request with `action` is the automation op above; both or neither is `bad_args`. Engines do not remember permission decisions on their own: the Browser keeps the per-site list (shown and revocable in site info) and answers with `remember: false`.

Errors use the usual shape `{error: {code, message}}` with codes `stale_ref`, `not_found`, `unsupported`, `timeout`, `forbidden`, `bad_args`. Agent use goes through Browser actions (`browser.snapshot/click/fill/press/select/hover/scroll/wait_for/console/network.v1`), which keep the Browser's control rules: while the person has taken over or pressed Stop, the Browser refuses agent actions before calling these ops.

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

### 3.5 `host.service` (long-running helpers; implemented in `mini-host/src/service.rs`)

For helpers that must keep running while the app is used: an engine pack's browser engine (a Chromium build driven over CDP), a local language server, a model runtime. `host.process` runs stay bounded; `host.pty` stays for people's terminals. The helper belongs to the app: it is stopped when the app is stopped, disabled or uninstalled and when Mini quits (on Linux also if the host dies, `PR_SET_PDEATHSIG`). Each helper leads its own process group, and stopping sends SIGTERM to the group, then SIGKILL after 3 s. Children get only `PATH HOME USER LOGNAME LANG LC_ALL LC_CTYPE TMPDIR XDG_RUNTIME_DIR DISPLAY WAYLAND_DISPLAY FONTCONFIG_PATH`. At most 4 running helpers per app and 16 in all (`conflict`).

`${dataDir}` is the app's own folder `<profile>/services/<appId>` (mode 0700; created on first use). It is the working directory of every helper of the app, and where an engine pack keeps its downloaded engine and its profile. Uninstall with purge deletes it (when no install of the app is left in any scope). `${port}` is a free loopback port the host picks for this start.

| op | args | result |
| --- | --- | --- |
| `start` | `{id, command, args?, readyTimeoutMs?}`. `id` 1–64 of `A-Za-z0-9._-`; `command` must be one of the manifest's `commands` (exact string); `args` ≤ 64 strings of ≤ 4 KB. `${port}` and `${dataDir}` are filled in in `args` (and `${dataDir}` in the command). With `${port}` the call returns once the helper accepts TCP connections on it (default wait 15 s, at most 60 s) | `{service}`; `service.alreadyRunning: true` when `id` was already running (nothing is started) |
| `stop` | `{id}` | `{stopped}` (false when it was not running) |
| `status` | `{id?, log?}` | `{service}` (null if unknown) with `id`; `{services}` without. `log: true` adds the last 16 KB of output as `log` |
| `probe` | `{}` | `{commands: [{command, path}], dataDir}`: each declared command and the executable it resolves to here (`path: null` when it is missing) |

`service`: `{id, appId, command, path, args (expanded), pid, port, running, startedAt, exit, proxy: "/api/v1/service/{appId}/{id}", stats, logTail}` with `exit` `{code, signal, at}` or null and `stats` `{processes, memoryBytes, cpuMs}` or null. `stats` covers the helper's whole process group (proportional set size, user + system CPU; Linux only, `null` elsewhere). Errors: `forbidden` (a command not in the allowlist; a caller that is not the app or its agent runs), `not_found` with `detail.reason: "command_missing"` (declared but not on this machine), `upstream_error` with `detail {reason: "exited", exit, logTail}` (it ended before it was ready), `timeout` with `detail {reason: "not_ready", logTail}`. Side effects: `start` `external`, `stop` `local`, `status` and `probe` `none`.

**Proxy.** `GET | HEAD | PUT | POST | DELETE /api/v1/service/{appId}/{id}/{path}` and the WebSocket upgrade of the same path reach `http://127.0.0.1:{port}/{path}` of a running helper. Only the app's own app token may use it (`Authorization: Bearer`, or `?token=` on WebSocket upgrades; the token is removed from the forwarded query); others get `forbidden`, a stopped helper `not_found`. Bodies up to 2 MB in and 32 MB out, 30 s per request, WebSocket messages up to 64 MB. Responses keep only `Content-Type` and always carry `Content-Security-Policy: sandbox`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, so a helper's HTML never runs with the host's origin. App CSP does not change: the proxy is on the host's own origin.

Event: `service.exited {appId, id, code, signal, expected}` (app-scoped) whenever a helper ends; `expected` is false when it was not asked to stop (a crash).

### 3.6 Browser engines (decided 2026-11-07)

Decisions: **light by default, choice up front, seamless switching.**
- The person picks an engine during onboarding and can switch any time in Settings › Browser engine. Only engines that are available on this platform are offered.
- **Built-in** costs nothing: WKWebView on macOS, WebKitGTK on Linux, WebView2 on Windows.
- **WebKit** is a downloadable pack where the built-in engine is not WebKit (Windows), or where a newer WebKit is wanted (Linux, WPE). On macOS it *is* the built-in engine.
- **Chromium (advanced, for developers)** is a downloadable pack.
- Platforms: macOS, Linux and Windows now; iOS and Android later.

**Engine packs** are `.minipkg` apps with an `engine` manifest block (`docs/research/BROWSER_ENGINES.md` § 4.1). The package stays tiny; the host downloads the per-platform artifact on demand, verifies `sha256` and `size`, unpacks it to `<profile>/engines/<packId>/<version>/`, and owns the helper process (one per engine and profile store, started on first use, stopped when idle for 5 min, when the pack is uninstalled, and when Mini quits).

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/engines` | S, A with `host.webview` | `[{id, family: "webkit"\|"chromium", label, builtIn, installed, downloaded, version?, downloadBytes?, diskBytes?, available, reason?, features: {extensions?, devtools?, drm?: [keySystems]}}]`. `id` is `"system"` or the pack's app id |
| POST | `/api/v1/engines/{id}/download` | S | Starts or resumes the download; progress as event `engine.progress {id, phase: "downloading"\|"verifying"\|"unpacking"\|"ready"\|"error", received, total, error?}` |
| DELETE | `/api/v1/engines/{id}/download` | S | Frees the artifact's disk; the pack stays installed |
| POST | `/api/v1/engines/switch` | S | `{to, migrate?: true}`: moves the shared profile's cookies from the current engine into `to`, sets core setting `browser.engine`, emits `engine.changed {from, to}`. Result `{cookies: {moved, skipped}, notMoved: ["localStorage", "indexedDB", "serviceWorkers", "cache"], warnings: string[]}` |

**One profile, several engines.** A store (`personal`, `agent`, `private`) is one logical profile. Each engine keeps its own physical storage for it, and cookies are carried across on every switch and whenever a tab opens in another engine. They are exported with the engine's own API (WKHTTPCookieStore, the WebKitGTK cookie manager, WebView2's CookieManager, CDP `Storage.getCookies`/`setCookies`). What cannot be carried across (site storage, IndexedDB, service workers, cache) is listed in the switch dialog: "Some sites may sign you out". History, bookmarks, passwords (Mini's vault) and tabs live in Mini, not in the engine, so they always carry over. `private` is never migrated.

**`host.webview` with an engine.** `create` takes `engine?: "system" | <pack id>` (default: core setting `browser.engine`). Every op, event, ownership rule and limit stays the same.
- Native engines (built-in) place a native view (§ 3.1).
- Off-screen engines (the Chromium pack in phase 1) stream pixels to the owning app instead:
  - event `webview.frame {id, seq, mime: "image/jpeg", data (base64), width, height, scale}`, app-scoped;
  - the app acks each frame with op `frameAck {id, seq}` (flow control);
  - the app sends input with op `input {id, events: [{type: "mouse"\|"wheel"\|"key"\|"text"\|"ime", …}]}`.
- The host maps the ops onto the engine (CDP for Chromium) and enforces page ownership, so no app ever gets raw access to an engine.
- Ops `cookies.export {store}` → `{cookies}` and `cookies.import {store, cookies}` are host-internal (`Actor::System` only), for the switch above.

**Implementation (`crates/mini-host/src/engines/`).** The host registers `host.webview` itself (`WebviewRouter`): it keeps the desktop's native provider as the `system` engine and sends pages of engine packs to the Chromium provider (Rust, CDP over WebSocket). Apps keep calling `POST /api/v1/cap/host.webview/{op}`; nothing else changes for them.

*Manifest `engine` block* (raw JSON in `mini-contract`, checked by the host): `{protocol: "mini.webview/1", family, version, channel?: "stable"|"beta"|"developer" (default stable), signer?, source?, artifacts: {<platform>: {url (https), sha256, size, entry}}, pixels?, features?}`. Platforms: `mac-arm64`, `mac-x64`, `linux64`, `linux-arm64`, `win64`. `source` and `signer` name where the build comes from (`chrome-for-testing` / `google-cft` today; Mini's own signed CEF build later), so a new pack version can swap the source without any app change. `dev.mini.engine.chromium` ("Chromium · developer preview (Chrome for Testing)", `channel: "developer"`) pins CfT 157.0.8103.38 for all four platforms. Chrome for Testing is for testing only and does not update itself: each person's Mini downloads it straight from Google's CfT URLs; Mini never re-hosts it.

*Registry entries* also carry `enabled`, `platform`, `selected`, `local` (a local override is in use), `offscreen`, `channel`, `signer`, `source`, `download: {phase, received, total, error} | null` (last download of this run) and `running: [{store, pid, product, startedAt, pages, stats}]` (`stats` as § 3.5). The response is `{engines, current, platform}`. Engine packs may read it with their own token, as may apps granted `host.webview`.

*Downloads.* `POST …/download` returns at once (`{id, phase, received, total}`; `alreadyRunning` when one is going; `phase: "ready"` when there is nothing to do). The artifact streams to `<profile>/engines/<packId>/.download/<version>.zip.part` and resumes from there (HTTP `Range`; a server that ignores it restarts the file). `size` and `sha256` are checked before anything is unpacked; a mismatch deletes the file and ends in `phase: "error"`. The zip is unpacked with confined paths and links, unix modes kept, at most 4 GB; the `entry` must be an executable file. On macOS any `com.apple.quarantine` attribute is removed (Mini's own downloads never set one). Older versions are removed once the new one is in place. `DELETE …/download` cancels a running download, stops the pack's engines and deletes everything under `<profile>/engines/<packId>/` except `profiles/` → `{id, freedBytes, stopped}`. If the deleted pack was `browser.engine`, the setting goes back to `system` (`engine.changed`). Uninstall with purge deletes the whole folder.
Overrides for development and tests (`<ID>` = the pack id in upper case with `_` for every other character): `MINI_ENGINE_ARTIFACT_<ID>=file:///…` or `https://…` (the manifest's `sha256`/`size` are still enforced), `MINI_ENGINE_LOCAL_<ID>=/abs/path/to/chrome` (use an engine already on this machine; the pack counts as downloaded), `MINI_ENGINE_IDLE_MS` (idle stop, default 300000).

*Processes.* There is one headless browser per pack × store, started on the first `create` (or cookie op) and stopped once it has had no pages for the idle time. They also stop when the pack is disabled, uninstalled or its artifact deleted, and when Mini quits (`Browser.close`, then SIGTERM, then SIGKILL to the process group; `PR_SET_PDEATHSIG` on Linux). `personal` and `agent` use `<profile>/engines/<packId>/profiles/<store>`. `private` uses a temporary incognito profile under `private/`, which is deleted when the browser stops. The host passes `--no-sandbox` only when it runs as root (containers) or with `MINI_ENGINE_NO_SANDBOX=1`.

*Ops on an off-screen page* (ids start with `cr_`). Ownership (`forbidden` for another app, `not_found` for an unknown id) and limits (24 pages per app, 64 in all, `conflict`) are the same as § 3.1. `create` also takes `scale?` (device pixel ratio 0.5–3, default 1), `quality?` (JPEG 10–100, default 70) and `visible?` (default true), and returns `{id, engine, offscreen: true}`. `setBounds` uses `w`/`h` as the viewport (and takes `scale?`). `x`/`y` and occlusion do not apply, because the app draws the frames in its own iframe. `show`/`hide` start and stop the frame stream. `zoom` is the page scale. `capture` → `{png}`. `list` merges both engines (rows of pack pages add `engine`). `closeAll` closes both. Without `engine`, a `browser.engine` pack that cannot open pages right now (not downloaded, disabled) falls back to `system`; an explicit `engine` fails instead (`conflict` with `detail.reason: "not_downloaded"`, `forbidden` with `disabled`, `unsupported_role` with `platform` or `family`). `frameAck`/`input` on a native page are `invalid_input`.
- `webview.frame {id, seq, mime, data, width, height, scale, offsetTop, pageScale}`: `width`/`height` are the page's CSS size. At most 2 frames are unacknowledged; then the engine pauses until `frameAck {id, seq}` (acks are cumulative; `show` starts a fresh window).
- `input {id, events}` (≤ 128) → `{sent}`, in order; the call returns once the last event was handled:
  - `{type:"mouse", action:"down"|"up"|"move", x, y, button?: "left"|"middle"|"right"|"back"|"forward"|0–4, buttons?, clickCount?, modifiers?}`
  - `{type:"wheel", x, y, deltaX, deltaY, modifiers?}` (pixels)
  - `{type:"key", action:"down"|"up"|"rawDown"|"char", key, code?, keyCode?, text?, modifiers?, repeat?}` (`down` of a printable key without Ctrl/Meta types it; Enter types `\r`)
  - `{type:"text", text}` (paste, committed IME text)
  - `{type:"ime", text, selectionStart?, selectionEnd?, commit?}` (composition; `commit` inserts it)
  - `modifiers` are bits: Alt 1, Ctrl 2, Meta 4, Shift 8. No other event type exists, so apps cannot reach CDP. `apps/browser-chromium/src/input.ts` converts DOM events into these.
- Popups (`window.open`, `target=_blank`) send `newWindow {url}` on the opener and are closed in the engine; the app opens the URL in a page it owns. JavaScript dialogs are accepted and downloads are denied (phase 1).

*Cookies.* Cookies use one shape in every engine: `{name, value, domain, path, expires? (unix s; absent = session), httpOnly, secure, sameSite?: "Strict"|"Lax"|"None", partitionKey?: {topLevelSite, hasCrossSiteAncestor}}`.
- `cookies.export {store, engine?}` → `{cookies}`.
- `cookies.import {store, cookies, engine?}` → `{imported, skipped}`. Expired and malformed cookies are skipped; a batch the engine refuses is retried one by one.
- `cookies.sync {from, to, store}` → `{moved, skipped}` copies one store across, for example to reopen a tab in another engine. `private` is refused.
- These ops are `Actor::System` only; without `engine` they use `browser.engine`.
- For `system`, the host calls the desktop provider's own `cookies.export`/`cookies.import` (as `Actor::System`, same arguments and results). Until that provider lists them, they are `unsupported_role` with `detail.reason: "unsupported"`, and a switch reports it in `warnings` (`cookies.moved` stays 0).
- A store the pack never used is reported as empty without starting the engine.

*Switch.* The result also has `from` and `to`. `migrate` defaults to true. `to` must be `system` or a pack that can open pages (`invalid_input` otherwise). The core setting `browser.engine` (default `"system"`) is checked the same way on `PUT /api/v1/settings`, and both emit `settings.changed`.

### 3.7 Widgets (decided 2026-11-07, for the Dashboard app)

Widgets are **data, not frames**: an app declares widgets, each backed by one of its own actions with side effect `none` that returns `WidgetData`. The Dashboard draws them with Mini's own components, so a dashboard of twenty widgets costs no extra iframes and they all look alike. People also build their own widgets from any `none` action of any app, without code.

Manifest (additive):
```jsonc
"widgets": [
  { "id": "due-soon", "title": "Due soon", "description": "Your tasks due in the next 7 days",
    "action": "teamboard.widget.due.v1",            // this app's own action, sideEffect "none"
    "sizes": ["s", "m", "l"], "defaultSize": "m",   // s 1×1, m 2×1, l 2×2, xl 4×2 grid cells
    "refreshSec": 300,                              // ≥ 30; also refreshed on focus and on demand
    "input": { "type": "object", "properties": { "limit": { "type": "integer" } } } }   // optional; per-instance settings form
]
```

```ts
type WidgetData = {
  kind: "metric" | "list" | "chart" | "table" | "markdown" | "progress" | "timeline" | "empty";
  title?: string; subtitle?: string; updatedAt?: number;
  value?: string | number; unit?: string; delta?: { value: number; good?: boolean }; caption?: string;   // metric
  items?: { id?: string; title: string; subtitle?: string; icon?: string; badge?: string; time?: number;
            tint?: "accent" | "agent" | "ok" | "warn" | "danger";
            open?: { app: string; view?: string; params?: unknown };              // click opens a view
            action?: { id: string; input?: unknown; label: string } }[];          // button runs an action (normal rules apply)
  series?: { name: string; points: [number | string, number][] }[]; chart?: "line" | "bar" | "area";   // chart
  columns?: string[]; rows?: (string | number)[][];                                // table
  markdown?: string;                                                               // markdown (no HTML)
  progress?: { value: number; max: number; label?: string };
  footer?: { text: string; open?: { app: string; view?: string; params?: unknown } };
  empty?: { text: string; action?: { id: string; input?: unknown; label: string } };
};
```
`GET /api/v1/widgets?context=current` (S, A with `actions.invoke`) lists every installed app's widgets. A custom widget is `{source: {action, input}, template: kind, map?: {title: "$.name", …}, refreshSec}`, stored by the Dashboard. Its `map` turns any action's JSON output into `WidgetData` with simple JSONPath-like paths.

### 3.8 Intents ("send to …", decided 2026-11-07)

Apps hand content to each other without knowing who handles it.
- **Declaring:** an app declares the intents it handles. Each one points at its own action (run headless) or its own view (opened with `params: {intent, data}`).
- **Sending:** a sender calls `mini.intents.send({intent, data})` (bridge `intent.send`). The shell lists the handlers installed in the context and shows a native chooser: icon, app name, title; ⌘-number picks; "Always use this" is remembered per intent.
- **Delivering:** the shell delivers to the chosen handler and answers the sender with `intent.result {re, ok, handler, output?}`. The sender never learns anything about other installed apps.

Standard intents and their `data`:

| intent | data |
| --- | --- |
| `share.text` | `{text, title?}` |
| `share.url` | `{url, title?, excerpt?}` |
| `share.file` | `{path}` (host.fs path) or `{name, mime, base64}` (≤ 2 MB) |
| `open.url` | `{url}` |
| `create.note` | `{text, title?}` |
| `create.task` | `{title, notes?, due?}` |
| `ask.agent` | `{prompt, attachments?: [{kind, title, text?, url?}]}` |

Manifest (additive):
```jsonc
"intents": [ { "intent": "share.url", "title": "Save to Notes", "action": "notes.create.v1" },
             { "intent": "ask.agent", "title": "Ask the Agent", "view": "panel" } ]
```
- With `action`, `data` is the action's input. Use `map` to rename fields, e.g. `{"text": "$.url"}`.
- Delivery goes through the dispatcher as the **sending app**, so the receiver's rules and approvals apply.

`GET /api/v1/intents?intent=&context=current` (S) lists the handlers.

### 3.9 Skills (decided 2026-11-07, PAR6)

A skill is a folder with one `SKILL.md`: instructions the Agent can follow, in the Agent Skills format.

```markdown
---
name: triage
description: Sort the inbox by sender and flag what needs a reply.
---
1. List the unread mail ...
```

- **Where they come from** (earlier wins a clashing name): the person's own `<profile>/skills/<name>/SKILL.md`; every enabled app visible in the context that declares `"skills": "<folder>/"` (the folder is inside the package, `<folder>/<name>/SKILL.md`; the manifest check rejects `..`, absolute, drive and backslash paths); later, team skills from the portal (versioned; not served yet, the portal API has no skills resource).
- **File rules:** `name` (lowercase letters, digits, `-` `_`, up to 64; defaults to the folder name) is what the person types as `/name`; `description` is one line (300 characters kept). Files over 64 KB, not UTF-8, symlinks (file or folder), and anything that resolves outside its root are skipped. At most 100 skills per source and 300 in all.
- **Reading:** `actions.invoke` ops `skills` (`{}` → `{skills: [{id, name, description, source, bytes, shadowed}]}`, no bodies) and `skill` (`{id}` → the same plus `body`; `id` is `profile:<name>` or `app:<appId>:<name>`, or a bare name resolved by precedence). Callers never pass a path: the host re-walks its sources. Same access as `actions.invoke` generally (an app must declare and be granted it); `GET /api/v1/skills?context=current` and `GET /api/v1/skills/read?id=` give the shell the same data.
- **Authority:** skill text is guidance written by the person or an app's author. The Agent fences it as data and every tool call still goes through the dispatcher, so a skill cannot grant anything.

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

**Questions inside a task** (frozen 2026-11-07 for Wave 7, H32). A run can ask the person something without leaving the task: `actions.invoke/ask {task, prompt, choices?: [{id, label}], allowText?: boolean, waitFor?: {kind: "sign-in"|"mfa"|"captcha"|"other", appId?, tabId?}}` (agent-actor apps only, `task` must be the caller's own run) creates a request of kind `question` with `detail {prompt, choices, allowText, waitFor}` and returns `{request}`; the caller waits with `actions.invoke/wait`. The person answers in Requests (or in the tab named by `waitFor`, which the shell brings forward with Done / Cancel): decision `answer` with `answer {choiceId?, text?}` (text ≤ 2000 chars), or `deny` (cancel). A question never asks for a password or code: the shell shows "Never type passwords here" and `waitFor` is the path for sign-ins. Unanswered questions expire with the run or after 30 minutes. Answers are the person's words and are not wrapped as untrusted.

**Run context in handlers.** Every action handler — worker handlers (§ 6) and UI handlers reached through `action.ui_invoke` — receives `ctx.actor {kind: "user"|"app"|"agent"|"external", appId?, runId?}` and `ctx.task` (the run id when an agent run invoked it), so an app can scope per-run state (for example the Browser's personal-tab approval) without asking callers to pass a run id.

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

Pages shown with `host.webview` are native views drawn **above** the shell's own HTML, so anything the shell pops up (menus, the palette, dialogs, sheets, the island card, the voice stage) would be hidden behind them. While any such overlay is open the shell *occludes* native pages: the desktop swaps each visible page for a picture of it, and swaps back when the last overlay closes.

**Shell code** takes part only through `ui/shell/src/state/occlusion.ts`: `occlude(reason)` returns a release function. Every `@mini/kit` `Popover`, `Dialog` and `Sheet` holds it while mounted (the shell installs `occlude` with the kit's `setOverlayHold`), so the account, workspace and apps menus, context menus, the install review and confirm dialogs need nothing else; the palette, the island card and the sidebar sheet hold it explicitly; toasts hold it only while they overlap an app frame that declares `host.webview`.

**Apps** that put their own HTML over their own native pages (the Browser's omnibox suggestions, menus, find bar) ask for the same: app → shell `{mini:1, type:"occlude", on:true}` while it is open and `{mini:1, type:"occlude", on:false}` when it closes (`mini.ui.occlude(on)` in `@mini/sdk`). The shell ignores `on:true` from a hidden frame and releases a frame's hold when the frame unmounts.

**Wire protocol** (desktop IPC through `window.ipc.postMessage`, which the shell's init script wraps with the per-launch nonce; desktop → shell calls are evaluated in the shell's main frame):

| step | direction | message |
| --- | --- | --- |
| 1 | shell → desktop | `{type:"occlude", on:true}` when the first overlay opens, then again every 1 s while held (a lease) |
| 2 | desktop | snapshots every visible page (macOS `WKWebView takeSnapshotWithConfiguration:`, Linux `webkit_web_view_get_snapshot`) |
| 3 | desktop → shell | `window.__MINI_SHELL__.occlusion({seq, pages:[{id, x, y, w, h, png}]})`: rects are the pages' last bounds in shell CSS pixels, `png` is base64 (no `data:` prefix), `seq` numbers this occlusion |
| 4 | shell | paints the pictures in place (above the panes, below every overlay), waits for them to decode and for two frames |
| 5 | shell → desktop | `{type:"occlusionPainted", seq}`; the desktop hides the native views (the pages keep their state; `list` still reports them) |
| 6 | shell → desktop | `{type:"occlude", on:false}` about 90 ms after the last overlay closed (so a menu that opens a dialog does not flicker) |
| 7 | desktop → shell | shows the views again first, then `window.__MINI_SHELL__.occlusion({seq, pages:[], done:true})`; the shell drops the pictures |

While pages are hidden, a page the app shows or creates stays hidden until step 7, and a `setBounds` moves the picture too (`window.__MINI_SHELL__.occlusionMove({seq, id, x, y, w, h})`). Nothing can leave pages hidden for good: if the acknowledgement (5) does not arrive within 600 ms the desktop hides the views anyway, snapshots that take longer than 1.5 s are skipped, a shell reload ends occlusion, and occlusion is a lease: the desktop shows the pages again when it has not heard `on:true` for 3.5 s. Outside the desktop window (`mini serve` in a browser) all of this is a no-op.

The shell also reports its viewport to the desktop, `{type:"viewport", w, h}` (CSS pixels, on load and on resize), so the desktop can check that the shell's CSS `y = 0` is the window's top edge and place pages correctly if WebKit insets the shell under a full-size title bar; and `{type:"window", op:"appearance", value:"light"|"dark"|"system"}` so the macOS window's glass follows the shell's theme.

### Top-bar status items, lifecycle, windows (decided 2026-11-07)

**Status items.** Besides the island (live activities) and the island takeover (voice), an app may show at most one small status item in the top band's right side: a download count, a recording dot, a sync state. `notify/status {icon, text?, tooltip?, progress?: 0..1, tint?: "accent"|"agent"|"ok"|"warn"|"danger", menu?: [{id, label}]}` sets it, and `notify/status {clear: true}` removes it. Clicks reach the app as `command {name: "status.click"}` or `command {name: "status.menu", args: {id}}`. The shell shows at most 4 items, most recent first, with the rest behind an overflow menu.

**Frame lifecycle (no reloads when switching).**
- **Frames stay put.** App iframes are never re-parented: moving an iframe in the DOM reloads it. They live in one frame layer and are positioned over their slot's placeholder. Switching apps, panes, slots or layouts only moves and shows or hides them.
- **Hidden frames stay alive,** up to `core.frames.keepAlive` (default 6) app frames beyond the visible ones. The least recently used hidden frame is discarded after the app has been sent `lifecycle {state: "discarding"}` and been given 300 ms to save.
- **States:** apps get `lifecycle {state: "active"|"hidden"|"discarding"}` (in addition to `visibility`).
- **Opting out:** a view can set `"keepAlive": true` in its manifest ViewDef (Terminal, Voice Island, a running Agent) so it is never discarded.
- **Hidden frames stay quiet:** they should stop timers and animations. The shell also throttles them by marking the iframe `inert`.

**Windows.** `openView({…, slot: "window"})` or the pane menu's "Open in new window" opens the view in its own native window. The desktop gets IPC `{type: "window.open", appId, viewId, params, title, nonce}` and opens a window whose shell runs in pop mode (`/?pop=<appId>&view=<viewId>`, token injected like the main window).
- **Pages follow the window:** native pages (`host.webview`) created by a frame in that window are placed in that window.
- **Closing:** closing the window closes the view; the pane menu can also move it back to the main window.
- **Platforms:** macOS, Linux and Windows each get a real window. In `mini serve` it is a browser popup.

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

### Island takeover (`topbar-island`, Voice Island)

A view in the `topbar-island` slot is normally a small card in the top band. The app **Voice Island** (`dev.mini.voice-island`, view `bar`) may take over the whole top band (`bar`) or the whole content area (`stage`) while a voice session is on. v1 honours this for that app id only; any other app's `island.mode` is dropped. The view stays mounted in the shell for as long as the app is installed and enabled, hidden in `rest`.

Modes: `rest` (hidden, the normal band shows), `bar` (the iframe is the band: from the sidebar's right edge to the window's right edge, 48 px high), `stage` (the iframe covers everything right of the sidebar, from the window's top to its bottom; the bar is the stage's top strip).

| message | fields | meaning |
| --- | --- | --- |
| app → shell `island.mode` | `id`, `mode` (`rest`\|`bar`\|`stage`) | ask for a mode. `mode: "bar"` from `rest` comes in, `stage` unfolds, `bar` from `stage` folds back, `rest` leaves. `mini.island.setMode()` in `@mini/sdk` |
| shell → app `island.mode` | `re?`, `mode`, `from`, `phase`, `reason?`, `durationMs`, `reduceMotion`, `bar`, `stage`, `safeLeft`, `chip` | `start`: the shell has moved the iframe's box and begins its animation now (`mode` is where it goes, `durationMs` how long). `end`: settled in `mode`. `refused`: nothing changed, `mode` is still in force and `reason` says why. `re` echoes the request `id` in the first answer; messages without `re` are the shell's own (a sync after the app reloaded: it sends `hello` and gets the current state without animation) |
| app → shell `island.start` | | from any frame of the app (its `main` view's Start button): start a session |
| shell → app `command` | `voice.start {source}`, `voice.press {source}`, `voice.release`, `voice.escape`, `voice.mute`, `voice.end` | the Voice button in the island, the shortcut, the native menu `voice` and, while the island is up and the shell has the keyboard, Esc, ⇧⌘M and ⌘. |

`bar` and `stage` are rectangles in window CSS pixels; `safeLeft` is how much of the bar's left edge the window's own controls (traffic lights) cover; `chip: {right, width}` is the part of the bar, measured from its right edge, where the shell draws the red "Mic in use" indicator. The app cannot hide or move that indicator and should keep the zone free. `visibility {visible}` is sent as usual: `false` in `rest` (the app should stop all animation), `true` otherwise.

Motion. `bar` ↔ `rest` is a 300 ms rise and fade in, 260 ms out. `bar` ↔ `stage` takes 540 ms on a critically damped curve (no overshoot): the iframe's box is the stage's box for the whole move and only its `clip-path` (an inset of the stage, from the bar strip to everything) is animated, on the compositor, so the iframe is never resized mid-flight; at the end the box swaps to the band (fold) or the clip is dropped (unfold). The app animates its own layers (night, orb, words) for the same `durationMs` from the `start` message, on the same curve (`criticallyDamped(u, 7.5)` in `@mini/sdk`). Asking for another mode mid-move retargets from the current position. With Reduce Motion the clip does not travel: durations are 160 ms and the app cross-fades (`reduceMotion: true`).

Native pages. Entering `stage` holds `occlude("voice-stage")` (see "Pop-ups over native pages") and waits two frames before the box covers them; the hold is released when the stage has folded away.

Shortcut. The shell reads the app's `shortcut` setting (`Alt+Space`, `Ctrl+Space`, `Ctrl+Alt+Space`, `F9`) and, while the shell page has the keyboard, sends `voice.press` on key down and `voice.release` on key up (hold to talk; a press shorter than 350 ms keeps listening). When Voice Island is not installed the Voice button and shortcut open the old Voice app instead. A shortcut that works while another application is in front needs the desktop (see CHANGE_REQUESTS VI4).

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
| `service.exited` | `{appId, id, code, signal, expected}` | app-scoped (§ 3.5) |
| `webview.frame` | `{id, seq, mime, data, width, height, scale}` | app-scoped, off-screen engine pages (§ 3.6) |
| `engine.progress` | `{id, phase, received, total, error?}` | engine artifact downloads (§ 3.6) |
| `engine.changed` | `{from, to}` | `browser.engine` switched (§ 3.6) |

Not emitted by the host today: `view.move`, `view.close`, `run.updated`.

Visibility: the shell and CLI tokens get every event; an app token (or agent run) gets events tagged with its own `appId` (`island`, `toast`, `badge`, `app.settings`, `action.ui_invoke`, `webview.event`), `context.changed`, and request events whose actor is that app or its runs; an external agent gets `context.changed`, `apps.changed` and its own request events.

## 8. Errors

`{ "error": { "code": "...", "message": "...", "detail"?: {} } }` with codes: `unauthenticated`, `forbidden`, `not_found`, `invalid_input`, `capability_not_declared`, `capability_not_granted`, `denied_by_rule`, `request_expired`, `request_denied`, `conflict`, `unsupported_role`, `worker_error`, `timeout`, `upstream_error`, `internal`.
