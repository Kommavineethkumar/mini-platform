# @mini/sdk

The app SDK for Mini. It has no runtime dependencies. Your app's page runs in a sandboxed iframe inside the Mini shell; the SDK does the handshake with the shell, then calls the host's API with the app token the shell hands over.

Exports:

| Import | What it is |
| --- | --- |
| `@mini/sdk` | `mini` (the singleton), `createMini`, error helpers, the SSE parser, the shared types from `@mini/types` |
| `@mini/sdk/worker` | Types and `defineWorker` for `src/worker.ts` (headless actions) |
| `@mini/sdk/vite` | `defineMiniApp`, the Vite preset that builds a whole app |

## Build your own app in 5 minutes

```sh
node tools/create-app.mjs my-app --id dev.acme.my-app --title "My App" --publisher acme:Acme
pnpm install
pnpm --filter @mini-app/my-app build
node tools/pack-apps.mjs --apps my-app        # -> packages/dev.acme.my-app.minipkg
```

That gives you `apps/my-app/` with a manifest, a Preact view, one worker action (`myapp.greet.v1`), and a test. The rest of this page explains each piece.

### 1. The manifest (`manifest.json`)

```json
{
  "schema": "mini.app/v1",
  "id": "dev.acme.my-app",
  "name": "My App",
  "version": "0.1.0",
  "publisher": { "id": "acme", "name": "Acme" },
  "icon": "icon.svg",
  "entry": { "ui": "ui/index.html", "worker": "worker.js" },
  "views": [{ "id": "main", "title": "My App", "slots": ["pane", "full-page"], "default": "pane" }],
  "actions": [{ "id": "myapp.greet.v1", "title": "Greet", "sideEffect": "local", "handler": "worker",
                "input": { "type": "object", "properties": { "name": { "type": "string" } }, "required": ["name"] } }],
  "capabilities": [{ "id": "storage.kv", "reason": "Remember things" }]
}
```

Every capability you use must be declared here with a plain-words `reason`; the person sees it when installing. An action is either `handler: "worker"` (runs headless in the host's QuickJS runtime, so agents and the CLI can call it with your app closed) or `handler: "ui"` (answered by your open view through `mini.handle`).

### 2. The view (`src/main.tsx`)

```tsx
import { render } from "preact";
import { mini } from "@mini/sdk";

await mini.ready();                  // handshake with the shell; also applies the theme (adds/removes `dark` on <html>)
const count = (await mini.kv.get<number>("count")) ?? 0;
await mini.kv.set("count", count + 1);
render(<p>Opened {count + 1} times</p>, document.getElementById("app")!);
```

`mini.ready()` rejects with `not_in_mini` when the page is not inside the shell. For development without the shell, pass `{ standalone: { hostUrl, token } }`, or use the dev host (below).

In standalone mode the host takes the caller's view from the token alone. A token minted for a view (`POST /api/v1/apps/{id}/token {instance}`, shell token only) acts as that view; an unbound app token acts as none, so `host.webview` refuses its view-scoped ops (`create`, page ops). The SDK names a view to the host (`X-Mini-Instance`) only when you pass `standalone.view.instance`, and the host refuses it unless it is the token's own view. `mintStandalone` makes a matching pair; run it in dev tooling (a script or the dev server), never in the app bundle, because it needs the shell token:

```ts
// dev script (Node): the shell token comes from `mini serve --dev` (`GET /api/v1/dev/shell-token`)
import { mintStandalone } from "@mini/sdk";
const standalone = await mintStandalone({ hostUrl: "http://127.0.0.1:7410", shellToken, appId: "dev.my-app", instance: "dev" });
// hand `standalone` ({hostUrl, token, app, view}) to the page, then in the page:
await mini.ready({ standalone });
```

What you get after `ready()`:

* `mini.context`, `mini.app`, `mini.view` (`{id, slot, params}`), `mini.theme` (`"light" | "dark"`), `mini.settings`, `mini.hostUrl`.
* `mini.on("theme" | "context" | "visibility" | "rect" | "settings" | "command" | "intent" | "slot" | "token" | "sidebar", fn)`. The SDK keeps `mini.view.slot` current after a move, replaces the app token when the shell renews it (for `fetch` and every new WebSocket; the events socket reconnects by itself), and answers a `command` that no `mini.handle` handler claims with `not_found`; `mini.sidebarVisible` says whether the shell sidebar is on screen. Also host events (for example `"apps.changed"`); the first one you subscribe to opens the events WebSocket lazily. Returns an unsubscribe function.
* `mini.kv.get/set/delete/list`.
* `mini.fs.list/read/write/stat/mkdir/remove` for `host.fs`.
* `mini.pty.spawn/list/write/resize/kill` and `mini.pty.connect(id)` for `host.pty`.
* `mini.net.fetch(url, init)` for `net.fetch` (returns `{status, headers, body, url}`).
* `mini.model.complete(req)` (async iterator of chunks) and `mini.model.models()`; `mini.model.catalog()` adds the `providers` (including unusable ones, with a `reason`) for pickers that group by provider.
* `mini.webview` for `host.webview` (falls back to an `<iframe>` when the host is not a desktop).
* `mini.vault`, `mini.portal.request(...)`, `mini.activity.list(...)`.
* `mini.ui.setTitle`, `island`, `toast`, `openView`, `focus`, `contextMenu` and `rect()`: requests to the shell.
* `mini.cap(capability, op, args)` and `mini.capStream(...)` (Server-Sent Events as an async iterator): the generic form of everything above.
* `mini.invoke(action, input)` returns the dispatcher's `InvokeResponse` (`ok`, `pending`, or `denied`). `mini.invokeOrWait(action, input)` waits for the person to decide on a pending request, then runs it. `mini.call(action, input)` returns just the output and throws on anything else.
* `mini.handle(actionId, fn)` answers a `handler: "ui"` action.
* `mini.intents.send({intent, data})` hands content to another app (CONTRACT § 3.8); a view named by a manifest `intents[].view` receives it with `mini.on("intent", ({intent, data}) => …)`.
* `mini.status.set({icon, text?, tooltip?, progress?, tint?, menu?})`, `clear()`, `onClick(fn)`, `onMenu(fn)`: one small item in Mini's top band (CONTRACT § 5).
* `mini.widgets.list()` and `mini.widgets.data(widget)` (needs `actions.invoke`); `checkWidgetData(v)` checks a widget action's output in your tests (CONTRACT § 3.7).

### 3. Typed actions

Declare the input and output shape once, share it between worker and view:

```ts
// core.ts
export type MyActions = {
  "myapp.greet.v1": { input: { name: string }; output: { message: string; count: number } };
};
// UI
const api = mini.typed<MyActions>();
const { message } = await api.call("myapp.greet.v1", { name: "Ada" });
```

### 4. The worker (`src/worker.ts`)

One dependency-free ES module whose default export is the action table. It must export every action declared with `handler: "worker"`; the build checks this.

```ts
import { defineWorker } from "@mini/sdk/worker";
import type { MyActions } from "./core";

export default defineWorker<MyActions>({
  async "myapp.greet.v1"({ name }, ctx) {
    const n = ((await ctx.cap("storage.kv", "get", { key: "n" })).value ?? 0) + 1;
    await ctx.cap("storage.kv", "set", { key: "n", value: n });
    return { message: `Hello, ${name}`, count: n };
  },
});
```

Workers have no DOM, no `fetch`, no Node. They reach the world only through `ctx.cap(capability, op, args)` and `ctx.invoke(action, input)` (typed `invoke<T = unknown>(action, input?): Promise<T>`: name the output type at the call, `await ctx.invoke<{ n: number }>("count")`). `ctx.actor`, `ctx.context`, `ctx.task`, `ctx.settings` and `ctx.log` are also available. Throw an `Error` with a message that makes sense to a person: it is shown as-is.

### 5. The Vite preset (`vite.config.ts`)

```ts
import { defineMiniApp } from "@mini/sdk/vite";
export default defineMiniApp({ root: import.meta.dirname });
```

`vite build` then produces exactly what a `.minipkg` contains:

```
dist/manifest.json   dist/icon.svg   dist/ui/index.html (+ assets, relative base)   dist/worker.js
```

The preset validates the manifest (ids, slots, handlers, capabilities) and fails the build when a worker action is declared but not exported by `worker.js`. `vite` (dev server) works too; open it through the dev host so the bridge has something to talk to.

### 6. Pack, run, test

* `node tools/pack-apps.mjs` zips every `apps/*/dist` into `packages/.local/<appId>.minipkg` and writes `packages/.local/catalog.json`. The output is deterministic (same bytes every time).
* The real host installs the package: `mini app install packages/.local/dev.acme.my-app.minipkg`.
* Without the host: `tools/dev-host` is a small stand-in (storage, `host.fs`, `host.pty`, action invoke, events, a fake shell). `tools/README.md` has the details. Your own app tests are plain vitest; the template shows how to test the worker with a fake `ctx`.

## Working with other apps and with Mini

**Intents** ("send to …"). Declare what you take, in the manifest:

```jsonc
"intents": [
  { "intent": "share.url", "title": "Save to Notes", "action": "notes.create.v1", "map": { "text": "{$.title}\n{$.url}" } },
  { "intent": "ask.agent", "title": "Ask the Agent", "view": "panel" },
  { "intent": "open.url", "title": "Open in Editor", "view": "main", "schemes": ["file"] }
]
```

With `action`, the intent's `data` is the action's input; `map` renames fields (`"$.path"`, a `"{$.a} {$.b}"` template, or a literal). The action runs as the **sending** app, so your rules and approvals apply. With `view`, the view opens with `params: {intent, data, from}`: listen with `mini.on("intent", fn)`. `schemes` limits a handler to data whose `url` has one of those schemes. Send with:

```ts
const r = await mini.intents.send({ intent: "share.url", data: { url, title } });
// r: { ok, handler, status: "ok" | "opened" | "cancelled" | "none" | "denied" | "pending" | "error", output?, error? }
```

The shell shows its chooser (⌘1–9 picks, "Always use this" is remembered per intent in the core setting `intents.defaults`); you only learn the chosen handler's id. Standard intents and their data: `share.text {text, title?}`, `share.url {url, title?, excerpt?}`, `share.file {path} | {name, mime, base64}`, `open.url {url}`, `create.note {text, title?}`, `create.task {title, notes?, due?}`, `create.event {title, notes?, start?, end?, url?}`, `ask.agent {prompt, attachments?}`. All but the file and `open.url` ones may add `back: {view, params}`, the way back to the thing in the sending app; read a received one with `parseIntentBack(data.back)`.

**Widgets.** Offer data to the Dashboard: a widget names one of your own actions with `sideEffect: "none"` that returns `WidgetData` (`@mini/types`).

```jsonc
"widgets": [{ "id": "pinned", "title": "Pinned notes", "action": "notes.widget.pinned.v1", "sizes": ["s", "m", "l"], "defaultSize": "m", "refreshSec": 120 }]
```

Test every widget action: `expect(checkWidgetData(await worker["notes.widget.pinned.v1"]({}, ctx))).toBeNull()`. The Vite preset and the host refuse widgets whose action is missing, someone else's, or not `none`.

**Status items.** `await mini.status.set({ icon: "download", text: "2", tooltip: "2 downloads", progress: 0.4 })` shows one small item in the top band (kit icon names or a `data:` image). Clicks arrive through `mini.status.onClick`, menu picks (`menu: [{id, label}]`) through `mini.status.onMenu`. The item goes away with `clear()` or when the app is stopped, turned off or removed.

**Chat channels.** `mini.channels` reaches the owner through the chat channels they connected in Settings › Devices and remote access › Channels (Telegram, Discord, Slack, WhatsApp and iMessage are built). `await mini.channels.send("Your export is ready")` needs the `channels.send` capability and resolves to `{ sent }`, the number of connected accounts reached (0 when none is connected; that is not an error). The text is 1 to 4,000 characters and arrives under the line `From the app <name>:` (on every message, when the text is too long for one); `{ channel: "telegram" }` as the second argument limits it to one channel. At most 10 sends per app per minute; past that the call rejects with `rate_limited` and `detail.retryAfterMs`. `await mini.channels.list()` needs `channels.read` and returns each channel's `state` and its connected accounts as `{ state: "connected", since }`, never who they are and not the bot's handle. In a remote session both calls reject with `forbidden`. Apps cannot read what the owner writes in the chat. Details: `developer/sdk-reference.md` § mini.channels.

## Errors

Everything that fails throws a `MiniApiError` (`code`, `message`, `detail`) with a code from the contract:

`unauthenticated`, `forbidden`, `not_found`, `invalid_input`, `capability_not_declared`, `capability_not_granted`, `denied_by_rule`, `request_expired`, `request_denied`, `conflict`, `unsupported_role`, `worker_error`, `timeout`, `upstream_error`, `rate_limited`, `internal`

`rate_limited` is HTTP 429 with `detail.retryAfterMs`, for example from `mini.channels.send`.

Plus three client-side codes: `not_in_mini` (no shell around the page, or it never answered the handshake), `not_ready` (you used `mini` before `await mini.ready()`) and `network_error` (the host is unreachable). `timeout` is also raised client-side when a bridge request or an approval wait runs out. Show `error.message` to people; branch on `error.code`. Use `isMiniError(e)` to narrow.

## Theming

The SDK sets the `dark` class on `<html>` before your first paint after `ready()` and follows later changes. Use the kit's CSS variables (`ui/kit/src/tokens.css`) and your app gets light and dark for free.

## Tests

```sh
pnpm --filter @mini/sdk test        # SSE parser, bridge handshake (MessageChannel), message validation, kv request shapes, ...
pnpm --filter @mini/sdk typecheck
```
