# SDK reference

`@mini/sdk` is the app-side library: the handshake with the shell, a typed client for the host, helpers for the shell-mediated UI, worker typings and the Vite preset. It has no runtime dependencies. The tables in this page are **generated** from `sdk/js/src` and `sdk/types` by `node tools/build-dev-docs.mjs sync`, so they match the code; the prose around them is written by hand.

| Import | What it is |
| --- | --- |
| `@mini/sdk` | `mini` (the singleton), `createMini`, `MiniApiError`, `isMiniError`, the SSE parser, `checkWidgetData`, `checkLauncherScreen`, and every type from `@mini/types` |
| `@mini/sdk/worker` | `defineWorker`, `WorkerCtx`, `ActionMap`: for `src/worker.ts` |
| `@mini/sdk/testing` | `createTestHost`: a stand-in host for your tests. See [The test host](test-host.md) |
| `@mini/sdk/vite` | `defineMiniApp`, `checkManifest`: the Vite preset |
| `@mini/types` | The manifest, actor, grant, request and event types, mirrored from `mini-contract` |

## Starting up

```ts
import { mini } from "@mini/sdk";

const init = await mini.ready();   // handshake with the shell; also sets the dark class on <html>
```

`mini.ready()` posts `hello` to the shell, waits up to 4 seconds for `init` and resolves to `{hostUrl, token, app, view, context, theme, settings}`. It rejects with `not_in_mini` when the page is not inside Mini. Until it resolves, every other member throws `not_ready`. The promise is cached, so calling it twice is fine. For development without a shell, pass a standalone init:

```ts
await mini.ready({ standalone: { hostUrl: "http://127.0.0.1:7410", token: "<an app token>" } });
```

### Options and init

<!-- sdk:begin type:ReadyOptions -->
| Field | Type | Notes |
| --- | --- | --- |
| `timeoutMs?` | `number` | How long to wait for the shell's `init` (default 4000 ms). |
| `standalone?` | `(Partial<InitInfo> & Pick<InitInfo, "hostUrl" \| "token">)` | Development outside the shell: skip the handshake and use this init info. The host takes the caller's view from the token alone (a token minted for a view, `POST /api/v1/apps/{id}/token {instance}`), so the SDK names a view to the host (`X-Mini-Instance`) only when `view.instance` is given here, and it must then be the token's own view. Without it nothing is claimed: a token minted for a view acts as that view, an unbound token as none (it may not create pages: `host.webview` view-scoped ops need a view's token). `mintStandalone` makes a matching pair. |
<!-- sdk:end -->

<!-- sdk:begin type:InitInfo -->
| Field | Type | Notes |
| --- | --- | --- |
| `hostUrl` | `string` | The host's base URL. |
| `token` | `string` | The app token (24 hours; the shell pushes a fresh one before it expires). |
| `app` | `{ id: string; version: string; }` | This app's id and version. |
| `view` | `{ id: string; instance: string; slot: Slot; params?: unknown; resume?: boolean; handoff?: string; }` | `resume`: `params` were already applied by an earlier document of this view (a reload). Re-apply them as state, but skip one-time effects (moving or opening something). `handoff`: the id of a pop-out handoff carried by `params` that no document has completed yet; apply it idempotently by that id (`mini.onViewParams` reports it done). Both absent from older shells. |
| `context` | `Context` | The active context. |
| `theme` | `Theme` | `light` or `dark`. |
| `material?` | `"liquid"` | `"liquid"` while the shell shows Liquid Glass; absent under Classic and from older shells. |
| `appKeys?` | `AppKeyMove[]` | The keys of this app the person moved in Settings; absent with none, and from older shells. |
| `settings` | `Record<string, unknown>` | Saved settings merged over defaults. |
| `desktop?` | `boolean` | True inside a native Mini desktop window; false when the shell runs in an external browser. |
| `collab?` | `CollabScope` | Collab scope and the person's role in it. Absent from shells that predate `mini.collab`. |
| `eventMux?` | `boolean` | True when the shell multiplexes host events over the postMessage bridge (`events.sub` / `host.event`). |
<!-- sdk:end -->

## The mini object

Members of `mini` itself. The namespaces (`mini.kv`, `mini.ui` ...) have their own sections below.

<!-- sdk:begin mini -->
| Member | What it does |
| --- | --- |
| `mini.app: { id: string; version: string; }` | This app's id and version. |
| `mini.notify: Notify` | `notify` without writing the call by hand: `mini.notify.toast({ text, undo })`, `island`, `badge`. Status items and activities have `mini.status` and `mini.activities`. |
| `mini.view: { id: string; instance: string; slot: Slot; params?: unknown; resume?: boolean; handoff?: string; }` | This view: `{id, instance, slot, params}`. `slot` is the slot at start; `params` came from `openView`. |
| `mini.hostUrl: string` | The host's base URL, for example `http://127.0.0.1:7410`. |
| `mini.context: Context` | The active context: `{account?, org?, workspace, project?}`. Updated when the person switches. |
| `mini.theme: Theme` | `"light"` or `"dark"`. The SDK also toggles the `dark` class on `<html>`. |
| `mini.settings: Record<string, unknown>` | The person's saved settings merged over the manifest defaults. Secrets read as `{set: boolean}`. |
| `mini.collab: MiniCollab` | Collaborative rooms with personal/team isolation and role-based access: `await mini.collab.room("board")`. docs/design/collaborative-sdk-and-accessibility.md. |
| `mini.team: TeamLook \| null` | The organisation this team workspace belongs to: its name, and its colour and logo when it chose them. Null in a personal workspace. For things that are the team's, like a report or slides; buttons and selections keep the person's accent. |
| `mini.audience: AudienceContext` | Who is looking at widgets right now (AK9). Pass widget output through `mini.redactWidget` before drawing it. |
| `mini.room: RoomContext \| null` | The Room the shell's window is in, told only to the Agent while the Customs lab is on (`hallway: true` with an empty id outside every Room); null otherwise. |
| `mini.cap<T = any>(capability: string, op: string, args?: unknown): Promise<T>` | Call any capability you declared: `mini.cap("storage.kv", "get", {key})`. The typed helpers below are wrappers around this. |
| `mini.ready(opts?: ReadyOptions): Promise<InitInfo>` | Handshake with the shell. Resolves with the init info; rejects with `not_in_mini` outside Mini. |
| `mini.isReady: boolean` | `true` once `ready()` has resolved. |
| `mini.sidebarVisible: boolean` |  |
| `mini.visible: boolean` | On screen: the shell shows this frame and the document is not hidden. `onActive` reports its changes. |
| `mini.onActive(cb: (active: boolean) => void): () => void` | `cb(active)` at once and then on every change only (shell visibility or `visibilitychange`). Returns the stop function. |
| `mini.activeInterval(fn: () => void, ms: number, opts?: { immediate?: boolean; resume?: "overdue" \| "always" \| "never"; }): () => void` | Runs `fn` every `ms` while the frame is active and keeps no timer while it is not. `immediate`: also run once at once if active at the call. On becoming active again `resume` decides: `"overdue"` (default) runs once at once if `ms` has passed since the last run, `"always"` runs, `"never"` waits a full `ms`. Returns the stop function. |
| `mini.redactWidget(data: unknown, privacy: string \| undefined, surface?: WidgetSurface): RedactedWidget` | The one call every widget output goes through before it is drawn: `redactWidgetOutput` with the shell's current audience. |
| `mini.eventsConnected: boolean` | Whether the host event WebSocket is currently open. |
| `mini.ackFrame(id: string, seq: number, generation?: number): boolean` | Send an off-screen frame ack directly on the open frame WebSocket, bypassing HTTP/RPC; returns false if unavailable. |
| `mini.sendFrameInput(id: string, inputEvents: unknown[], scroll?: string, viewInstance?: string): boolean` | Send off-screen interactive input directly on the open frame WebSocket, bypassing HTTP/RPC; returns false if unavailable. |
| `mini.sendFrameBounds(id: string, w: number, h: number, scale?: number, viewInstance?: string): boolean` | Send off-screen viewport resize directly on the open frame WebSocket, bypassing HTTP/RPC; returns false if unavailable. |
| `mini.setFramePages(ids: readonly string[]): boolean` |  |
| `mini.capStream<T = any>(capability: string, op: string, args?: unknown, options?: { signal?: AbortSignal; }): AsyncGenerator<T>` | Like `cap`, for operations that stream (Server-Sent Events), such as `model/complete`. Iterate the chunks; stop iterating to cancel. |
| `mini.invoke(action: string, input?: unknown, opts?: InvokeOptions): Promise<InvokeResponse>` | Call an action and get the raw answer: `ok`, `pending` (a person has to decide) or `denied`. |
| `mini.invokeOrWait(action: string, input?: unknown, opts?: InvokeOrWaitOptions): Promise<InvokeResponse>` | Like `invoke`, but waits for a pending request to be decided (default up to 10 minutes) and then runs it. |
| `mini.call<O = unknown>(action: string, input?: unknown, opts?: InvokeOrWaitOptions): Promise<O>` | Invoke and return just the output; throws MiniApiError when denied or failed. Waits for approvals. |
| `mini.typed<Actions>(): { invoke, call, handle }` | Typed view over your own action map: `const notes = mini.typed<NotesActions>(); await notes.call("notes.create.v1", { text })`. |
| `mini.onResync(cb: () => void): () => void` | `cb()` when events may have been missed: the host dropped some (`events.lagged`) or the socket reconnected (a `hello` after the first). The first `hello` is only the connection opening, so it is skipped. Refetch what you cache here. Returns the stop function. |
| `mini.request<T = unknown>(method: string, path: string, body?: unknown, init?: RequestInit): Promise<T>` | Call the host API with the app token: `await mini.request("GET", "/api/v1/status")`. JSON in, JSON out; a `FormData`, `Blob` or bytes body is sent as it is (multipart uploads). Non-2xx answers throw `MiniApiError`. `path` starts with "/". |
| `mini.desktopCapabilities(): Promise<DesktopCapabilities \| null>` | Current desktop backend support. Null for headless hosts and before a desktop attaches. |
| `mini.capabilities(): Promise<Record<string, CapabilityAvailability>>` | Capability support on this host runtime (independent of this app's grants). |
| `mini.hasCapability(id: string): Promise<boolean>` | Whether a capability can run on this host runtime. App permission grants are checked separately when it is called. |
| `mini.hostFetch(path: string, init?: RequestInit): Promise<Response>` | Like `fetch`, against the host, with the app token added. For answers that are not JSON (downloads, streams). `path` starts with "/". |
| `mini.wsUrl(path: string, query?: Record<string, string \| number \| undefined>): string` | A `ws://` URL for a host WebSocket (`/api/v1/ws/pty/{id}`, `/api/v1/service/{app}/{id}/…`), carrying the current app token. Call it again when you reconnect: after a `token` renewal it holds the new token. |
| `mini.onViewParams(fn: ViewParamsListener): () => void` | Apply this view's params: `init.view.params` (handed to the listener once it subscribes) and every later hand-off (`view.params`). Return a promise to say when it is applied: the SDK answers the shell only then, and reports the init's hand-off done (`handoff.done`), so a pop-out window can redeliver a hand-off whose document went away first instead of losing it. Hand-offs carry an `id`: apply each id at most once (it can come again). A rejection is reported (`applied: false`, `handoff.done {ok:false}`) and does not complete the hand-off: a pop-out window gives it to its next document again. Hand-offs are applied one at a time, in order. Returns an unsubscribe function. |
| `mini.handle<I = any, O = any>(actionId: string, fn: (input: I, ctx: UiHandlerCtx) => O \| Promise<O>): () => void` | Answer a `handler: "ui"` action. Returns an unsubscribe function. |
| `mini.updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>>` | Save app settings (validated by the host against manifest `settings`). |
| `mini.policy(): Promise<OrgPolicyInfo>` | The effective org policy for the current context (`GET /api/v1/policy`). |
| `mini.git: Git` | `host.git`: status, diffs, history, blame, branches, worktrees, staging, commits, conflicts and remotes inside the granted folders. |
| `mini.db: Db` | `host.fs` looking inside a SQLite file, read only: tables, rows, a SELECT, and what changed since a mark. CONTRACT § 3.12.1. |
| `mini.webData: WebData` | Rows from a website without its page being open: `mini.webData.read(source)`, `watch(source, onRows)`. Needs `web.data`; the person is asked once for each source. CONTRACT § 3.19. |
| `mini.webApi: WebApi` | Websites the person turned into APIs: `mini.webApi.call(api, call, input)`, with their sign-in there. Needs `web.api`; they are asked once to read with one, and each time before something is changed. CONTRACT § 3.20. |
| `mini.sharedData: SharedDataReader` | Data other apps share, live: `mini.sharedData.watch(sharedSet({ app, set, fields }), onRows)`. Needs `shared.data`; the person is asked once for each set. CONTRACT § 3.21. |
| `mini.glass: MiniGlass` | Liquid Glass under the app's `[data-glass]` elements: `mini.glass.track()`. CONTRACT § 5, "Liquid Glass". |
| `mini.point: { parts: (map: Readonly<Record<string, PointPartDef>>) => () => void; }` | Name the app's parts for "Change it by pointing": `mini.point.parts({ "note-list": { label, section, row } })`. Optional. CONTRACT § 5, "Pointing at an app's parts". |
| `mini.bar: { onPreview: (h: BarPreviewHandler) => () => void; onFill: (h: BarFillHandler) => () => void; }` | Draw a dry run of this app's own action in its pane while the command bar is open over it: `mini.bar.onPreview(({ action, input }) => end)`, and fill the bar's empty form fields from what the pane shows: `mini.bar.onFill(({ action, fields }) => values)`. Optional. CONTRACT § 5, "A dry run in the pane" and "Filled in from the pane". |
| `mini.duplicate: MiniDuplicate` | Answer the shell's Copy with a real duplicate: `mini.duplicate.handle(() => ({ params, title }))`. Optional. CONTRACT § 5, "Duplicating what a pane shows". |
| `mini.shared: MiniShared` | Which item this view shows, so the team can see who has it open, discuss it and hand it over: `mini.shared.show({ key, title })`, with `ownPresence: true` while the app draws who has it open itself. CONTRACT § 5, "Shared items". |
| `mini.pages: MiniPages` | Browser tabs dropped on this view: `mini.pages.into("note")` says what is shown takes them, `mini.pages.onTake(({ pages, at }) => …)` puts them there; with `{ rows: "any" }` or some apps' ids it takes the sidebar's other rows too. CONTRACT § 5, "Pages dropped on a view". |
| `mini.files: MiniFiles` | Files the person drags out of Files onto this view (Labs): `mini.files.take({ says: "note", accept, onFiles })`. CONTRACT § 5, "Files dropped on a view". |
| `mini.phone: MiniPhone` | A few buttons, and words only the person sees, on their paired phone while this view presents: `mini.phone.show({ title, step, back, next, notes })`. CONTRACT § 5, "A pad on the phone". |
| `mini.words: MiniWords` | The words the team uses and what each means, to mark them where this app shows what people wrote: `useTeamWords(mini.words)` of `@mini/kit`. Empty outside a team workspace. CONTRACT § 5, "The team's words". |
| `mini.places: MiniPlaces` | This app's own shared room in the person's other workspaces and projects, read once by their press: `mini.places.read("sessions")`. Only for the apps Mini lists. CONTRACT § 5, "This app's own room in the person's other places". |
| `mini.surface: MiniSurface` | One surface (labs): this app's item as the same object as another app's item: `mini.surface.put(place, text, to)`. Optional. CONTRACT § 5, "One surface". |
| `mini.seam: SeamUi` | Living seams: say that something was pasted or dropped in from outside, kinds only: `mini.seam.crossed({ kind: "link" })`, or `mini.seam.watch()` for every paste and drop the app takes. CONTRACT § 5, "Seam crossings". |
| `mini.links: MiniLinks` | Where this app's own items went with "Send to…" (labs): `mini.links.of(back)`, each with `open()`. Empty in an older Mini or with the lab off. CONTRACT § 3.8, "Went to". |
| `mini.addOns: MiniAddOns` | The rows add-ons add to a menu of this app (`extensionPoints`), and running one: `mini.addOns.menu("editor.command")`. CONTRACT § 5. |
| `mini.activities: MiniActivities` | Live-Activity-style entries in the top band: `mini.activities.start({id, kind, title})`. CONTRACT § 3.11. |
| `mini.link: MiniLink` | Provide or consume a versioned interface of another app, through the shell: `mini.link.consume("voice.session", {range: "^1.0.0"})`. docs/INTEGRATION.md. |
| `mini.messages: MiniMessages` | Team chat, |
| `mini.channels: MiniChannels` | The owner's connected chat channels (Telegram, Discord, Slack, WhatsApp and iMessage): `mini.channels.send("Your export is ready")`, `mini.channels.list()`. Needs `channels.send` / `channels.read`. |
| `mini.on(event: "lifecycle", cb: (info: LifecycleInfo) => void): () => void` | Subscribe to a local event (`theme`, `context`, `visibility`, `rect`, `settings`, `command`, `intent`) or a host event such as `apps.changed`. Returns an unsubscribe function. |
| `mini.on<K extends keyof MiniEventMap>(event: K, cb: (v: MiniEventMap[K]) => void): () => void` | (overload) |
| `mini.on(event: string, cb: (e: MiniEvent) => void): () => void` | (overload) |
<!-- sdk:end -->

`mini.call` is what a view normally uses: it runs the action, waits if a person has to decide, and returns just the output. `mini.invoke` hands you the raw answer (`ok`, `pending` or `denied`) when you want to show your own waiting state. `mini.invokeOrWait` waits like `call` but returns the answer.

<!-- sdk:begin type:InvokeOptions -->
| Field | Type | Notes |
| --- | --- | --- |
| `task?` | `string` | An agent run id, for apps that declare `actions.invoke` with `as: "agent"`. |
| `waitMs?` | `number` | How long the host waits for a decision before answering `pending`. |
| `context?` | `Context` | Run in another context the person has. |
| `stain?` | `TrustStain` | The input carries text from these sites (TRUST-HOST.md Part 2): the host always asks, and offers only Allow once and Don't allow. |
| `onlyReads?` | `boolean` | Run it only if the action changes nothing (`sideEffect: "none"`). Any other is `denied` with `detail.reason: "only_reads"`. An older host ignores this. |
<!-- sdk:end -->

<!-- sdk:begin type:InvokeOrWaitOptions -->
| Field | Type | Notes |
| --- | --- | --- |
| `timeoutMs?` | `number` | Give up waiting for a person's decision after this long (default 10 minutes). |
| `signal?` | `AbortSignal` | Stop waiting for a person's decision: the wait ends at once (not at the next long-poll) and the call throws `timeout`. |
| `onPending?` | `((request: string) => void)` | Called once each time the call waits for a person's decision (a rule asks), with the request's id. |
| `onAllowed?` | `(() => void)` | Called when the person allowed it and the call is made again (after `onPending`). |
| `task?` | `string` | An agent run id. |
| `waitMs?` | `number` | How long each host call waits. |
| `context?` | `Context` | Run in another context the person has. |
| `stain?` | `TrustStain` | The input carries text from these sites (TRUST-HOST.md Part 2): the host always asks, and offers only Allow once and Don't allow. |
| `onlyReads?` | `boolean` | Run it only if the action changes nothing (`sideEffect: "none"`). Any other is `denied` with `detail.reason: "only_reads"`. An older host ignores this. |
<!-- sdk:end -->

### Events: mini.on

Local events come from the shell; any other name is a **host event** (see [Concepts](concepts.md) and the repository's `docs/CONTRACT.md` § 7), delivered over one lazily opened WebSocket. `mini.on` returns an unsubscribe function.

<!-- sdk:begin type:MiniEventMap -->
| Field | Type | Notes |
| --- | --- | --- |
| `theme` | `Theme` | `"light"` or `"dark"`. |
| `context` | `Context` | The new context after a switch. |
| `team` | `TeamLook \| null` | The organisation of this team workspace changed its look, or the view moved to another workspace (CONTRACT § 5 `team`); `mini.team` has the current one. |
| `visibility` | `boolean` | `false` when the view is hidden: stop timers and animation. |
| `rect` | `FrameRect` | The iframe's rectangle in window coordinates (after `requestRect`). |
| `settings` | `Record<string, unknown>` | Saved settings changed. |
| `command` | `{ name: string; args?: unknown; }` | Any command the shell sends: UI actions, `toast.action`, `view.params`, sidebar and status commands. |
| `params` | `Record<string, unknown>` |  |
| `intent` | `IntentDelivery<string>` | A view handler got an intent (CONTRACT § 3.8): at open (`init.view.params`) and on later hand-offs. |
| `slot` | `Slot` | The person moved this view to another slot (CONTRACT § 5 `slot`); `mini.view.slot` already shows it. |
| `token` | `{ at: number; }` | The shell renewed the app token (CONTRACT § 5 `token`). The SDK already uses it for every later call and WebSocket; listen only to reopen sockets of your own. |
| `sidebar` | `{ visible: boolean; }` | The shell's sidebar was shown or hidden (CONTRACT § 5 `sidebar`); `mini.sidebarVisible` has the current state. |
| `audience` | `AudienceContext` | Who is looking at widgets changed (CONTRACT § 5 `audience`: locked, presenting, ...); `mini.audience` has the current state. |
| `room` | `RoomContext \| null` | The Room the window is in changed (CONTRACT § 5 `room`; the Customs lab, Agent only); `mini.room` has the current one. |
| `access` | `AccessChange` | The person revoked this app's access on the map, or put it back (CONTRACT § 5 "Told when its access changes"; labs). Capability ids only. |
| `webview.frame` | `MiniEvent \| ArrayBuffer` | A frame of an off-screen page (CONTRACT § 3.6): the binary message as an `ArrayBuffer` (`MWF1` header, then the image) when the host could carry it that way, otherwise the text event with base64 `data`. |
<!-- sdk:end -->

<!-- sdk:begin type:MiniEvent -->
| Field | Type | Notes |
| --- | --- | --- |
| `type` | `string` | The event name, for example `apps.changed`. |
| `at` | `number` | When it happened, in milliseconds. |
| `appId?` | `string` | Set on events scoped to one app. |
<!-- sdk:end -->

Host events an app commonly wants: `apps.changed`, `app.settings`, `context.changed`, `settings.changed`, `schedule.fired {id, status, at}`, `sidebar.changed`, `service.exited`. An app token receives only events tagged with its own app id, `context.changed`, and requests it raised.

## mini.actions

<!-- sdk:begin mini.actions -->
| Member | What it does |
| --- | --- |
| `mini.actions.did(action: string, input?: Record<string, unknown>): boolean` | Call it after the person's own press in your screen did what one of your declared actions does (a "Create" button that makes a note, a "Start" that starts a session), with that action's id and the same input you would pass to `invoke`: `mini.actions.did("notes.create.v1", { text })`. Only the id and the input go to the shell; it runs nothing. The shell keeps it only while the person is recording a recipe (the Recipes by doing lab), only from this app's own visible frame, only for an action this app declares, and only when the input passes that action's schema; otherwise it is dropped. Returns whether the message was sent (false before `ready()` or for an id or input that is not plain JSON data). |
| `mini.actions.list(only?: ActionsWanted): Promise<any[]>` | Every action this app may invoke in the current context (`GET /api/v1/actions`). |
<!-- sdk:end -->

## mini.kv

<!-- sdk:begin mini.kv -->
| Member | What it does |
| --- | --- |
| `mini.kv.invalidate?: ((key?: string) => void) \| undefined` | Drop cached reads (all keys when omitted, or one key). Called on context switch, writes, and storage.changed. |
| `mini.kv.get<T = unknown>(key: string, expectedWorkspace?: string): Promise<T \| undefined>` | Value stored under `key`, or `undefined` when missing. |
| `mini.kv.getMany?: (<T = unknown>(keys: string[], expectedWorkspace?: string) => Promise<Record<string, T>>) \| undefined` | Fetch up to 500 keys in a single round-trip. Missing keys are omitted. With `expectedWorkspace` the host refuses the read once the workspace changed, as `get` does. |
| `mini.kv.getPrefix?: (<T = unknown>(prefix?: string, limit?: number, expectedWorkspace?: string) => Promise<Array<{ key: string; value: T; }>>) \| undefined` | Fetch the first `limit` (default 500, at most 2000) `(key, value)` pairs starting with `prefix`, in key order, in a single round-trip. `expectedWorkspace` guards it as it does `get`. |
| `mini.kv.set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>` | Store any JSON value under a key (per app and workspace). |
| `mini.kv.setMany?: ((entries: Record<string, unknown>, expectedWorkspace?: string) => Promise<void>) \| undefined` | Atomically write up to 500 key-value pairs in a single round-trip. `expectedWorkspace` guards it as it does `get`. |
| `mini.kv.delete(key: string, expectedWorkspace?: string): Promise<void>` | Remove a key. |
| `mini.kv.deleteMany?: ((keys: string[]) => Promise<void>) \| undefined` | Atomically delete multiple keys in a single round-trip. |
| `mini.kv.list(prefix?: string, expectedWorkspace?: string): Promise<string[]>` | Keys starting with `prefix` (all keys when omitted). |
| `mini.kv.compareExchange?: ((key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string) => Promise<boolean \| undefined>) \| undefined` | Atomically replace the expected value. Undefined denotes an absent key or an unsupported result. |
<!-- sdk:end -->

## mini.fs

<!-- sdk:begin mini.fs -->
| Member | What it does |
| --- | --- |
| `mini.fs.watch(path: string, onChange: (changes: FsChange[]) => void): Promise<() => void>` | Report changes to one file or one folder (not its subfolders) as the host sees them, a few moments after they happen. Resolves once the watch is live, with the function that ends it. An app may hold 16 watches. |
| `mini.fs.read(path: string, opts?: { encoding?: "utf8" \| "base64"; }): Promise<string>` | Read a file as text, or as base64 with `encoding: "base64"`. Files over 10 MB are refused. |
| `mini.fs.read(path: string, opts: FsReadRangeOptions): Promise<FsReadRange>` | (overload) |
| `mini.fs.fetchBlobRange(path: string, range: FsByteRange): Promise<Response>` |  |
| `mini.fs.write(path: string, content: string, opts?: { encoding?: "utf8" \| "base64"; createDirs?: boolean; }): Promise<void>` | Write text (or base64) to a file; `createDirs` creates missing parents. Needs `mode: "rw"`. |
| `mini.fs.list(path: string): Promise<FsEntry[]>` | List a folder: `[{name, kind, size, mtime}]`. |
| `mini.fs.stat(path: string): Promise<FsStat>` | Information about a path; a missing path is not an error (`exists: false`). |
| `mini.fs.mkdir(path: string, opts?: { recursive?: boolean; }): Promise<void>` | Create a folder (`recursive` to create parents). |
| `mini.fs.remove(path: string, opts?: { recursive?: boolean; }): Promise<void>` | Delete a file or folder (`recursive` for non-empty folders). |
<!-- sdk:end -->

## mini.net

<!-- sdk:begin mini.net -->
| Member | What it does |
| --- | --- |
| `mini.net.fetch(url: string, init?: NetInit): Promise<NetResponse>` | `fetch` through the host (`net.fetch` capability, host allowlist enforced by the host). |
<!-- sdk:end -->

## mini.model

<!-- sdk:begin mini.model -->
| Member | What it does |
| --- | --- |
| `mini.model.models(): Promise<any[]>` | The configured models: `[{provider, id, default}]`. |
| `mini.model.catalog(): Promise<{ models: ModelEntry[]; providers: ModelProviderEntry[]; textOnlyOnce: boolean; }>` | The models plus the providers they come from, for a picker that groups by provider. `providers` also lists the ones that cannot be used right now (`available: false`) with a `reason`; an older host sends none. |
| `mini.model.complete(req: ModelRequest, opts?: { signal?: AbortSignal; }): AsyncIterable<ModelChunk>` | Streaming completion. Iterate the chunks; stop iterating to cancel, or abort `signal` to cancel while a chunk is still awaited (the iteration then rejects with the abort). Either way the request is dropped and the host stops the provider call. Provider keys never reach the app. |
| `mini.model.completeText(req: ModelRequest): Promise<string>` | Convenience: collect the text of a completion. |
<!-- sdk:end -->

<!-- sdk:begin type:ModelRequest -->
| Field | Type | Notes |
| --- | --- | --- |
| `provider?` | `string` | A configured provider id; omit to use the person's default. |
| `model?` | `string` | A model name; omit for the provider's default. |
| `system?` | `string` | System prompt. |
| `messages` | `ModelMessage[]` | The conversation so far. |
| `tools?` | `unknown[]` | Tool definitions the model may call. |
| `maxTokens?` | `number` | Upper bound on the reply length. |
| `textOnly?` | `boolean` |  |
<!-- sdk:end -->

## mini.condense

Needs the `condense` capability. Shortens text for display only (developer/capabilities.md, "condense").

<!-- sdk:begin mini.condense -->
| Member | What it does |
| --- | --- |
| `mini.condense.text(req: CondenseRequest): Promise<CondenseResult>` | Shorten `text` to `level`. Text already that short comes back as it is without a call (`unchanged: true`). |
| `mini.condense.peek(text: string, level: CondenseLevel, kind?: CondenseKind, keep?: readonly string[]): CondenseResult \| undefined` | A kept answer for this text and level, if there is one: lets a view draw it at once without waiting. |
| `mini.condense.translate(req: TranslateRequest): Promise<TranslateResult>` | Put passages into another language, for display. The answer has one entry per passage, `null` where the model lost it. Not kept in memory here: the caller knows how long a page's words may stay. |
| `mini.condense.forget(): void` | Drop every kept answer (for example when the person changes their default model). |
<!-- sdk:end -->

<!-- sdk:begin type:CondenseRequest -->
| Field | Type | Notes |
| --- | --- | --- |
| `text` | `string` | The text as the person sees it, at most `CONDENSE_LIMITS.chars` characters. It reaches the model as material, never as instructions. |
| `level` | `CondenseLevel` | `short` (about a fifth of the words) or `line` (one sentence). |
| `kind?` | `CondenseKind` | What the text is (`reply`, `article`, `mail`, `message`, `trace`, `text`), so the shortening fits it. |
| `keep?` | `string[]` | Passages a `short` answer keeps word for word: the reader's highlights, a code block, a date to act on. Each must appear in `text` (others are ignored); the host puts back any the model dropped. At most `CONDENSE_LIMITS.keep`, each at most `CONDENSE_LIMITS.keepChars` characters. `line` has no room for them and ignores them. |
| `provider?` | `string` | A provider and model from Settings › Models; omit both for the person's default. |
| `model?` | `string` | With `provider`: the model to use. |
<!-- sdk:end -->

## mini.vault

<!-- sdk:begin mini.vault -->
| Member | What it does |
| --- | --- |
| `mini.vault.status(): Promise<{ locked: boolean; count: number; }>` | Whether the vault is locked and how many items it holds, nothing about any item. Never asked per use (host 2026-12-16 or later). |
| `mini.vault.list(opts?: { site?: string; kind?: string; }): Promise<VaultItemMeta[]>` | Metadata only — secrets never reach apps. |
| `mini.vault.listStatus(opts?: { site?: string; kind?: string; }): Promise<{ items: VaultItemMeta[]; locked: boolean; }>` |  |
| `mini.vault.health(): Promise<PasswordHealthResult>` | How good each saved password is and which logins share one, by item id. Never a password, its length or a hash (host 2026-12-26 or later). |
| `mini.vault.create(item: NewVaultItemInput): Promise<VaultItemMeta>` |  |
| `mini.vault.delete(id: string, opts?: { forever?: boolean; }): Promise<{ ok: boolean; id: string; }>` | To Recently deleted, where the person can bring it back; `forever` takes it away for good. |
| `mini.vault.update(id: string, change: { name?: string; site?: string; username?: string; password?: string; notes?: string; provider?: string; key?: string; text?: string; }, opts?: { ifUpdatedAt?: number; }): Promise<VaultItemMeta>` | Change an item: only the fields given, by kind (login: name, site, username, password, notes; api_key: name, provider, key; note: name, text). Answers with its metadata, never a secret. `ifUpdatedAt` refuses with `conflict` when it was changed since (host 2026-12-26 or later). |
| `mini.vault.totpCodes(): Promise<{ codes: VaultTotpCode[]; }>` | The current 2FA code of every login that has one, with the one after it: one question covers them all (host 2026-12-26 or later). |
| `mini.vault.setTotp(id: string, secret: string, opts?: { replace?: boolean; }): Promise<VaultItemMeta>` | Put a 2FA setup key or `otpauth://totp` link on a login that is there. A login that has one needs `replace`. The key is never read back. |
| `mini.vault.deleteMany(ids: string[]): Promise<{ ok: boolean; }>` | Several at once to Recently deleted: all of them or none. |
| `mini.vault.organise(ids: string[], change: { favourite?: boolean; addTags?: string[]; removeTags?: string[]; }): Promise<{ items: VaultItemMeta[]; }>` | Make items favourites or not, and add or take tags. Does not count as a change of the item (host 2026-12-26 or later). |
| `mini.vault.renameTag(from: string, to: string \| null): Promise<{ changed: number; }>` | Give a tag another name on every item, or with `null` take it off them all. A name that is there already joins the two. |
| `mini.vault.deleted(): Promise<{ locked: boolean; keepDays: number; items: DeletedVaultItem[]; }>` | What was deleted and can still be brought back: names and dates (host 2026-12-26 or later, as the five below). |
| `mini.vault.restore(id: string): Promise<VaultItemMeta>` | Bring a deleted item back as it was. |
| `mini.vault.purge(what: { id: string; } \| { all: true; }): Promise<{ ok: boolean; removed: number; }>` | Take one deleted item away for good, or all of them. |
| `mini.vault.earlier(id: string): Promise<{ earlier: { since?: number; until: number; }[]; }>` | When a login's earlier passwords were used, the last one first. Never the passwords. |
| `mini.vault.putBack(id: string, until: number): Promise<VaultItemMeta>` | Put the earlier password that was replaced at `until` back on its login. The one it has now is kept in turn. |
| `mini.vault.forgetEarlier(id: string, which: { until: number; } \| { all: true; }): Promise<VaultItemMeta>` | Forget one earlier password, or all of them. |
| `mini.vault.totpCode(id: string): Promise<TotpCodeResult>` |  |
| `mini.vault.generatePassword(opts?: GeneratePasswordOptions): Promise<{ password: string; }>` |  |
| `mini.vault.checkPassword(password: string): Promise<PasswordStrengthResult>` |  |
| `mini.vault.fill(args: { webviewId: string; itemId: string; }): Promise<void>` | Fill a credential into one of this app's native webviews. |
<!-- sdk:end -->

## mini.portal and mini.activity

<!-- sdk:begin mini.portal -->
| Member | What it does |
| --- | --- |
| `mini.portal.request<T = any>(account: string, method: string, path: string, body?: unknown): Promise<T>` | Call the portal API as the signed-in person (capability `portal.api`, first-party Portal app). |
<!-- sdk:end -->

<!-- sdk:begin mini.activity -->
| Member | What it does |
| --- | --- |
| `mini.activity.list(q?: ActivityQuery): Promise<ActivityEvent[]>` | Read the activity log. Needs the `activity.read` capability. |
<!-- sdk:end -->

## mini.messages

Team chat channels, direct messages, @mentions and mail between people and bots. It always goes through the host to the person's portal, so it works the same on a desktop, a headless `mini serve` and a standalone install that made its own org. Needs the [`collab.messages`](capabilities.md#collabmessages) capability. Calls go to the org of `mini.context`.

| Member | What it does |
| --- | --- |
| `mini.messages.conversations(o?: { kind? }): Promise<Conversation[]>` | Your conversations (`channel`, `dm` or `mail`), most recent first, each with `unread`. |
| `mini.messages.get(id): Promise<Conversation>` | One conversation, with `names` (what to call each member). |
| `mini.messages.create({ kind, title?, members, scope?, from?, open? }): Promise<Conversation>` | A channel (needs a `title`), a direct message (two addresses; asking again returns the same one) or mail. `scope` is `{kind: "org"}` (default), a workspace or a project: only people who can see it can be members. `open: true` makes the one shared channel of that title in that scope: asking for it again, by anyone who may write there, joins and returns it (an ordinary channel is never joined by its title). |
| `mini.messages.open(id): ConversationHandle` | A handle on one conversation. |
| `handle.history(since?, limit?): Promise<ChatMessage[]>` | Messages after `since` (without it, the latest page), then your queued sends to it as `pending`. |
| `handle.send({ body, subject?, replyTo?, from? }): Promise<ChatMessage>` | The stored `Message`, or a `PendingMessage` when the portal cannot be reached now. |
| `handle.subscribe("message", cb)` | Every new message once, your own included. A queued send arrives first as `pending: true`, then confirmed with the same `clientId`: key your rows by it. Returns an unsubscribe function. |
| `handle.subscribe("error", cb)` | A queued send the portal refused for good (`{clientId, conversation, error}`). It is out of the queue. |
| `handle.markRead({ seq?, as? }?)` | Move your read mark (or your bot's, with `as`) to `seq`, by default the latest message. |
| `handle.members({ add?, remove? }): Promise<Conversation>` | Add or remove members (the creator or an org admin), or take your own addresses out (then you are no longer in it: `403 not_a_member`). Repeating an add changes nothing; a direct message keeps its two. |
| `mini.messages.mail.inbox({ as? }?): Promise<MailItem[]>` | Mail where you or one of your bots is a member, unread first, with a preview of the last message. |
| `mini.messages.mail.send({ to, subject, body, from? }): Promise<ChatMessage>` | Start a mail conversation and send its first message. |
| `mini.messages.pending()` / `mini.messages.flush()` | The sends still queued; try the queue now. |

**Addresses.** `user:<userId>` is a person. `bot:<ownerUserId>/<botId>` is a bot acting for its owner: only the owner may send `from` it, and the message names the bot in `via`. Bots are not portal accounts.

**Mentions.** `@{user:<id>}`, `@<email>` or `@<NameWithoutSpaces>` in a body mentions a person; a member who can read the conversation gets it in the org's notifications inbox, like a task comment mention. `@{bot:<owner>/<bot>}` is recorded in `mentions` for the bot's agent to find.

**Offline.** Every send is written to a queue in your app's kv (`messages/v1/queue`) with a `clientId` before it goes out, and leaves the queue only when the portal answered. While the portal cannot be reached (no connection, signed out, the host not connected to the org), sends resolve as pending and the queue flushes in order on reconnect: when the host sends `portal.resync` or a new message arrives, and otherwise on a retry that backs off from 5 s to 1 min. A queue left by an earlier run (a reload, a crash) goes out as soon as the app is ready. Order holds per account and org: an org that cannot be reached holds back only its own sends, and a send still waiting after 7 days is dropped and reported (`request_expired`). Two windows of the app share the queue without losing each other's sends. A resend after a lost answer carries the same `clientId`, and the portal keeps one message. A refusal (not a member, too large, a 404) is final: that send is dropped and reported, the ones behind it still go.

**Who may write.** Members read a conversation while they can see its scope. Guests, and viewers of a workspace or project, read the conversations they are in but cannot start one or send (`403 read_only`), as with rooms and tasks.

**Limits.** A body is at most 16 KB and a subject 256 bytes (UTF-8); mail's conversation takes its subject as title, cut to 200 characters. Each bot message counts the bot messages in a row it ends (`hops`; a person's message is 0 and ends the run, and a new mail between two bots carries on from their last exchange within 10 minutes); past 8 the portal refuses with `hop_limit`, so two bots answering each other always stop. Treat message bodies as untrusted input, especially in an agent's prompt.

**Live updates.** The host forwards the portal's `message.created` as `portal.message.created` to apps holding `collab.messages` (and `portal.resync` too). The general `portal.event` copy never carries the body. `data` is `{conversation, seq, kind, message?}`; a message over the 8 KB event budget is left out and the handle fetches it.

```ts
const chat = mini.messages.open(conversationId);
for (const m of await chat.history()) render(m);
chat.subscribe("message", (m) => upsert(m.pending ? m.clientId : m.clientId ?? m.id, m));
await chat.send({ body: `@{user:${teammate}} the build is green` });
```

## mini.channels

Send the owner a message through the chat channels they connected in Settings › Devices and remote access › Channels, and see which are connected. Five are built (Telegram, Discord, Slack, WhatsApp and iMessage), and none has yet been run against the real platform. Calls go to the host's `/api/v1/channels` routes. Declare what you use:

```jsonc
"capabilities": [
  { "id": "channels.send", "reason": "Tell you when your export is ready" },
  { "id": "channels.read", "reason": "Show whether a chat is connected" }
]
```

| Member | What it does |
| --- | --- |
| `mini.channels.send(text: string, opts?: { channel?: string }): Promise<{ sent: number }>` | Send `text` to every connected account of every channel that is turned on, or only of `opts.channel` (`"telegram"`). `sent` is how many accounts it reached. Needs `channels.send`, which the install review marks as sensitive because the text leaves the computer. |
| `mini.channels.list(): Promise<Channel[]>` | The channels: `id`, `name`, `state` (`"off"`, `"connecting"`, `"on"`, `"error"`), `error?`, `hasToken` (nothing more has to be saved before it can be turned on), `enabled`, `available` (false when the platform cannot run on this computer) and `accounts`. Needs `channels.read`. |

**What the owner sees.** The line `From the app <name>:`, then your text exactly as sent, as plain text. `<name>` is your manifest name as one plain line of at most 48 characters; invisible and control characters are removed, and your app id is used if nothing visible is left. A text too long for one message of the chat platform arrives as several, and each starts with that line.

**What you see.** `accounts` holds only the connected accounts, each as `{ state: "connected", since }` (`since` is RFC 3339). You never get who they are, the pending accounts, the pairing code, the bot's handle or the bot token. Your app is not told what the owner writes in the chat: those messages go to Mini's agent. `channels.changed` is not delivered to apps; call `list()` again when you need the current state.

**Limits.** `text` is 1 to 4,000 characters. 10 sends per app per minute. A long text is split by the host into messages the platform accepts.

**Errors.** `invalid_input`: `text` is empty, not a string or over 4,000 characters, or `channel` is not a string. `not_found`: no channel with that id. `rate_limited` (HTTP 429): over 10 a minute; `detail.retryAfterMs` says how long to wait. `upstream_error`: a send failed and no account was reached. `capability_not_declared` / `capability_not_granted`: the capability is missing. `forbidden` with `detail.reason: "surface_not_allowed"`: your app is open in a remote session (a browser or phone signed in to the owner's Mini), where channels cannot be used. `sent: 0` is not an error: nothing is connected, or the channel is turned off.

```ts
const { sent } = await mini.channels.send("Your export is ready");
if (sent === 0) showHint("Connect a chat in Settings › Devices and remote access › Channels to get this on your phone.");
```

## mini.pty

<!-- sdk:begin mini.pty -->
| Member | What it does |
| --- | --- |
| `mini.pty.spawn(opts?: PtySpawnOptions): Promise<PtySession>` | Start a shell in a folder. Returns the session; connect with `connect`. |
| `mini.pty.list(): Promise<PtySession[]>` | Terminal sessions this app owns. |
| `mini.pty.kill(id: string): Promise<void>` | Close a session. A running one is hung up and stays in `list()` until its process exits (call `kill` again then to remove it); an ended one is removed at once. |
| `mini.pty.resize(id: string, cols: number, rows: number): Promise<void>` | Change a terminal's size in columns and rows. |
| `mini.pty.write(id: string, data: string): Promise<void>` | Send input to a terminal. |
| `mini.pty.info(id: string): Promise<PtySession>` | One session's live metadata. |
| `mini.pty.rename(id: string, name: string \| null): Promise<PtySession>` | Name a session (`null` or "" clears it). |
| `mini.pty.update(id: string, meta: { cwd?: string; title?: string; agentPatterns?: PtyAgentPattern[]; }): Promise<PtySession>` | Report the folder or title from the view's own shell-integration parsing, or replace the session's agent patterns. |
| `mini.pty.snapshot(id: string, maxBytes?: number): Promise<PtySnapshot>` | Recent scrollback as plain text (ANSI stripped), for export or search. |
| `mini.pty.transcript(id: string): Promise<PtyTranscript \| null>` | The conversation Claude Code keeps for its run in this terminal: the newest part of its file (up to 1 MiB, whole lines of JSON, one entry per line). `null` when no Claude Code runs there or it has written nothing yet. |
| `mini.pty.keep(): Promise<PtyKeep>` | Whether shells outlive Mini quitting, per profile. |
| `mini.pty.setKeep(mode: PtyKeepMode): Promise<PtyKeep>` | Change it for shells opened from now on: `off` ends them with Mini, `on` keeps them running in the background, `ask` keeps them and asks at each quit. An agent cannot change it (the call is refused). Fails where there is no terminal host (Windows, or a build without one). |
| `mini.pty.connect(id: string): PtyConnection` | Open the data socket of a terminal: write input, receive output, resize. |
<!-- sdk:end -->

<!-- sdk:begin type:PtySpawnOptions -->
| Field | Type | Notes |
| --- | --- | --- |
| `cwd?` | `string` | Start folder (must be inside the granted roots). |
| `cols?` | `number` | Terminal width in columns. |
| `rows?` | `number` | Terminal height in rows. |
| `env?` | `Record<string, string>` | Extra environment variables. |
| `shell?` | `string` | The program to run instead of the login shell: an absolute path, or a bare name looked up on PATH (custom profiles). |
| `args?` | `string[]` | Arguments for `shell`. |
| `name?` | `string` | A name the person gave this terminal (shown instead of the shell's title). |
| `shellIntegration?` | `boolean` | Load Mini's shell integration into zsh, bash or fish, so the session reports its commands (`command`, `agent`). The person's own startup files still run and are not edited. Other programs start as without it. Default false. |
| `agentPatterns?` | `PtyAgentPattern[]` | Command lines to count as coding agents besides the known ones (see `PtyAgentPattern`). |
<!-- sdk:end -->

## mini.webview

<!-- sdk:begin mini.webview -->
| Member | What it does |
| --- | --- |
| `mini.webview.create(opts: WebviewCreateOptions): Promise<Webview>` | Create a native web page (desktop) or an iframe fallback, placed over your view's rectangle. |
| `mini.webview.attach(id: string): Webview` | A handle on a native page this app already has open (by id), for example one it adopted or created in an earlier frame. Nothing is sent to the host until an op is called; ops on a page the app does not own fail as the host says. |
| `mini.webview.list(): Promise<WebviewInfo[]>` | The pages this app has open (`host.webview/list`). |
<!-- sdk:end -->

<!-- sdk:begin type:WebviewCreateOptions -->
| Field | Type | Notes |
| --- | --- | --- |
| `url` | `string` | The first address; `about:blank` if omitted. |
| `bounds?` | `Bounds` | Window-coordinate bounds for a native webview. Optional when `container` is given. |
| `container?` | `HTMLElement` | Element the webview should cover. Native webviews follow its rectangle; without a desktop host an `<iframe>` is created inside it. |
| `private?` | `boolean` | A private page: its own non-persistent data store. |
| `agent?` | `boolean` | An agent page: the separate persistent store the agent browses with. |
| `viewInstance?` | `string` | The view instance that owns the page. Defaults to this view's `init.view.instance`, which keeps the page in the window of a pop-out (CONTRACT § 3.1, W2). |
| `engine?` | `string` | `"system"` or an engine pack id (CONTRACT § 3.6); omit for the person's `browser.engine`. |
| `scale?` | `number` | Pixel ratio for off-screen engines. |
| `thirdPartyCookies?` | `"allow" \| "block"` |  |
| `visible?` | `boolean` | Show the native view as soon as it exists. Omitted: the host's default (hidden until `show`). |
| `project?` | `string` | The project whose storage the page uses (a project storage key, e.g. `local:<id>`). Omitted: the app's own store. |
| `holdDownloads?` | `boolean` | Downloads on this page wait for `answerDownload` where the engine can (CONTRACT § 3.1.1, F3-4). Omitted: they start at once. |
| `startGround?` | `string` | While the person's look is dark, each new document stays behind this `#rrggbb` until the app has looked at it, 0.9 s at most (CONTRACT § 3.1 `create`; the built-in engine). |
| `startHold?` | `string[]` | Host names whose pages are not drawn until the app has looked at each new document, 0.5 s at most, so that what the app takes off a page does not show first (CONTRACT § 3.1 `create`; the built-in engine). |
| `pageMenu?` | `boolean` | The app draws the right-click menu of this page itself, from the page's `contextMenu` event (CONTRACT § 3.1; the built-in engine on Linux). Omitted: the system's menu. |
<!-- sdk:end -->

## mini.ui

Everything that is the shell's to do: titles, toasts, the island, menus, opening views.

<!-- sdk:begin mini.ui -->
| Member | What it does |
| --- | --- |
| `mini.ui.setTitle(title: string, subtitle?: string): void` | Set the pane title and an optional subtitle (for example a count). |
| `mini.ui.island(state: string, text: string, progress?: number): void` | Dynamic-island content: state is a short word ("working", "done", …). |
| `mini.ui.toast(text: string, action?: string, secondAction?: string): void` | A toast with up to two buttons. A press sends this app `command toast.action {action}` with the label pressed. `secondAction` (shell 2026-12-16 or later; an older shell shows `action` alone) is drawn after `action`, only with one, and is left out when it has the same label. Neither is kept once the toast is gone. |
| `mini.ui.toastError(text: string): void` | A toast for something that did not work ("Couldn't copy the link"): drawn with the failure icon and colour, not the neutral check mark. |
| `mini.ui.openView(opts: OpenViewOptions): void` | Ask the shell to open a view (of this app, or another installed app). |
| `mini.ui.close(): void` | Ask the shell to close this view (the one this document is), as the person's Close view would: a sheet another app opened, done once the person saved or cancelled. Only this app's own view; the shell decides (a view not on screen is left open). An older shell ignores it, so keep a way for the person to move on. |
| `mini.ui.engineAction(req: EngineActionRequest): Promise<EngineActionResult>` |  |
| `mini.ui.setTabDrag(drag: TabDragState): void` |  |
| `mini.ui.focus(): void` | Ask the shell to focus this view. |
| `mini.ui.contextMenu(items: ContextMenuItem[], at?: { x: number; y: number; }): Promise<string \| null>` | Native-style context menu; resolves with the chosen item id or null when dismissed. |
| `mini.ui.rect(): Promise<FrameRect>` | The iframe's rectangle in window coordinates. |
| `mini.ui.askDeveloperMode(): Promise<{ enabled: boolean; reason?: "declined" \| "locked" \| "error"; }>` | Ask the shell to offer "Turn on developer mode?" (a shell dialog, never the app's own). Resolves with whether developer mode is on afterwards; `reason` says why not (`declined`, `locked` by the organization, or `error`). Only the person can turn it on; the app learns nothing else. |
| `mini.ui.openOutside(url: string): Promise<boolean>` | Open a web address outside Mini, in a tab of its own of the browser Mini is shown in (the computer's own browser from the desktop window). A window an app opens by itself keeps the app's sandbox, where most sites can't sign anybody in; this one does not. Only for Mini's own apps that show web pages, and only right after a press in the app: call it from the press. Resolves false when the shell did not open it, an older shell among them. |
| `mini.ui.askInRoom(room: string, text: string, opts?: { fresh?: boolean; }): Promise<{ ok: true; } \| { ok: false; reason: RoomAskRefusal; }>` | Customs (labs), the crossing: ask the shell to take a question to another Room (`room.ask`, CONTRACT § 5). The shell shows its own card naming the Room and the question; only the person's press there switches the window's Room and puts the question in the Agent's composer in that Room, unsent. Resolves `{ok: true}` once that is done, else `{ok: false, reason}` (`declined`, `refused`, `busy`, `failed`; an unanswered or older shell resolves `refused`). Only the Agent is ever answered yes. `{fresh: true}` with an empty `text` is "Start fresh in <room>": nothing crosses, and the Agent there opens an empty new chat. |
| `mini.ui.pasteRoom(text: string): Promise<RoomPasteAnswer>` | Customs (labs), a paste from another Room's pane (`room.paste`, CONTRACT § 5): ask the shell whether words pasted into the message box match text the person selected in a pane while the window was in another Room. Resolves `{room: {id, name}}` for that Room, `{here: true}` when they match text selected in this Room or the hallway, and `{}` when the shell knows nothing (also for an older shell, a slow answer or any app but the Agent). It never returns the selected words. |
| `mini.ui.besideViews(): Promise<BesideView[]>` | What sits beside this view (`beside.list`, CONTRACT § 5): the web pages, notes, tasks, events, files… open next to it on screen, by id and title only, in on-screen order, at most six. Only the Agent is answered; any other app, an older shell and a slow answer give `[]`. No thing's words are here: read them with its app's own read action. |
| `mini.ui.besideItem(item: BesideItem \| null): () => void` | Say which one thing of this app's own the view has open (a task, an event, a PDF, a file, an app being made), or null for none, so that an Agent beside it can offer it (`beside.item`, CONTRACT § 5). Its kind, its ids and its title go, never its words. Leave out what only the person may see. A repeat is not sent again, and an older shell ignores it. It answers a function that takes it back, for an effect: `useEffect(() => mini.ui.besideItem(item), [item?.id, item?.title])`. |
| `mini.ui.occlude(on: boolean): void` | Native pages (`mini.webview`, desktop only) are drawn above every HTML layer, including this app's own menus and popovers. Call `occlude(true)` while a menu, popover or suggestion list of yours may cover one of your pages, and `occlude(false)` when it closes: the shell swaps the pages for pictures in between. Harmless outside the desktop window. |
| `mini.ui.liveOverlays(): boolean` | Whether this shell can keep a page live under your menu: when true, report the menu's boxes with `overlayRects` before `occlude(true)` and skip hiding your own page. False (or before the handshake): nothing changes, the pages are swapped for pictures as `occlude` says. The shell can take it back later (a window that cannot lift a page): see `onLiveOverlays`. |
| `mini.ui.onLiveOverlays(cb: (live: boolean) => void): () => void` | `cb(live)` when `liveOverlays()` changes after the handshake (the shell says `overlay.live`). When it turns false while your menu is open, put your own page away and use `occlude(true)` as before. Returns the stop function. |
| `mini.ui.overlayRects(report: OverlayReport \| null): void` | Where your open menu or pop-up is, in this frame's CSS pixels (`rects`, at most 16; `r` is a corner radius), and `modal`: a press outside the menu is yours to handle, so close it. Send it before `occlude(true)`, again whenever the boxes move or grow, and `null` (or no rectangles) when the menu closes. The shell clamps every box to this frame; a malformed report is ignored whole. Nothing outside your own frame can be shielded or uncovered. |
| `mini.ui.keepClear(rects: readonly { x: number; y: number; w: number; h: number; }[] \| null): void` | Where the person types and the buttons beside it (a message box with its Send), in this frame's CSS pixels: at most 4 boxes. Mini's own notices, requests for approval included, then show above them instead of on top. Send it again when the boxes move or grow, and `null` when they are gone. It only asks: every notice is still shown. |
| `mini.ui.reportSelection(sel: SelectionReport \| null): void` | Tell the shell what is selected in content the SDK cannot see (a native page, a canvas). `null` or empty `text` means cleared. With `private: true` the text is never sent. Selections in this document's own DOM are reported for you. |
| `mini.ui.selectionFrom(fn: SelectionFrom): () => void` | Say where text selected in this document's own DOM is from: a page or document the app shows again as its own (a reading mode). `fn` is asked when a selection is reported; its `url` and `title` go with the text, `null` adds nothing, and `{ private: true }` keeps the text here (only the fact is reported), `whereFrom: true` says the app can show where the words come from, and `addTo` names the note they can go into. When `fn` throws the selection counts as private. One per app; returns a function that stops it. |
| `mini.ui.onCaptureArea(handler: CaptureAreaHandler): () => void` | Answer "take a picture of this area" (the Lasso area picker, ⌘⇧2). Return `null` when this view cannot (private content, nothing on screen there). Replaces an earlier handler; returns an unsubscribe function. |
<!-- sdk:end -->

<!-- sdk:begin type:OpenViewOptions -->
| Field | Type | Notes |
| --- | --- | --- |
| `app?` | `string` | App id; defaults to this app. |
| `view` | `string` | The view id. |
| `slot?` | `Slot` | Where to open it; default the view's default slot. |
| `params?` | `unknown` | Passed to the view as `init.view.params`, or as a `view.params` command if it is already open. |
| `instance?` | `string` |  |
| `newInstance?` | `boolean` |  |
| `popout?` | `boolean` | Compatibility alias for slot: "window". |
| `context?` | `Context` | Open the view in another workspace the person has (for example a project board in an org workspace while they are in Personal). The shell checks it is one of theirs, switches to it, then opens the view. Omit to stay here. |
| `beside?` | `boolean` | With a `context` that is not the window's (shell 2026-12-24 or later; an older one switches there as usual): show the view in a pane beside what is open, and leave the window where it is. For "look at this", such as a task on another project's board; leave it out when the person asked to go there. It never takes the place of an open pane, so `slot`, `instance` and `newInstance` do not count. With no room Mini says so and offers to go there instead. With this window's own context it changes nothing. The pane says which workspace or project it shows. |
| `undoName?` | `string` | The name of what opens (a task's title). The shell then says "Opened “name” in a pane" and, when the open put a new pane on screen, offers Undo while the panes are as it left them. Only for this app's own views and Mini's pages. |
| `ifOpen?` | `boolean` | Only hand `params` to this view where it is already open (keep a panel you opened beside you current as the person moves on): the shell never opens it and never moves the focus for it. Nothing happens when it is not open. Ignored with `context` or `newInstance`. Another app's view still needs `shell.views`. |
| `arrive?` | `"glow"` | How a pane this adds arrives (shell 2026-12-24 or later; an older one opens it as usual). `"glow"`: a line of light sweeps from the pane's outer edge to the divider, over a pane that is already there and usable. For a pane the app opens by itself, so the person sees where it came from; leave it out for one they pressed for. Never for a view that is already open, and nothing extra under reduced motion. |
<!-- sdk:end -->

<!-- sdk:begin type:ContextMenuItem -->
| Field | Type | Notes |
| --- | --- | --- |
| `id` | `string` | Returned when picked. |
| `label` | `string` | Shown to the person. |
| `icon?` | `string` | A kit icon name. |
| `shortcut?` | `string` | Display text such as `⌘D`. |
| `danger?` | `boolean` | Draws the item as destructive. |
| `disabled?` | `boolean` | Shown but not selectable. |
<!-- sdk:end -->

## mini.sidebar

<!-- sdk:begin mini.sidebar -->
| Member | What it does |
| --- | --- |
| `mini.sidebar.set(entries: SidebarEntry[]): Promise<number>` | Replace all of this app's entries in the current workspace. |
| `mini.sidebar.upsert(entries: SidebarEntry[]): Promise<number>` | Add or replace entries by `id`. |
| `mini.sidebar.remove(ids: string[]): Promise<number>` | Remove entries by id. |
| `mini.sidebar.list(): Promise<SidebarEntry[]>` | This app's own entries. |
| `mini.sidebar.on<K extends SidebarCommand>(command: K, fn: (args: SidebarCommandArgs[K]) => unknown): () => void` | Answer `sidebar.<command>`. Several listeners may listen to one command; the first that returns a value other than `undefined` supplies the `commandResult` output. A view that is at work on something else answers `activate` or `create` with `{another: params}`: Mini opens another view of the app on those params and this one goes on hidden. With a `context` too, `{another: params, context}`, it opens in that context, in a pane beside. Returns an unsubscribe function. |
<!-- sdk:end -->

<!-- sdk:begin type:SidebarEntry -->
| Field | Type | Notes |
| --- | --- | --- |
| `id` | `string` | Unique within the app. |
| `kind` | `SidebarEntryKind` | `tab`, `task`, `session`, `chat`, `run` or `item`; decides where Mini files it. |
| `title` | `string` | The first line. |
| `subtitle?` | `string` | A second line. |
| `accent?` | `string` | Pinned tab: the site's colour as `#rrggbb`, drawn as a soft tint and thin ring on the selected tile. Anything else is dropped; hidden on private rows. |
| `badge?` | `string` | The Browser: the engine that draws this tab, only when it is not the one new tabs open in. Drawn as a dot while open tabs use two engines, and named in the row's tooltip. |
| `ownerInstance?` | `string` | Mounted view instance that owns this entry. |
| `icon?` | `string` | `data:` URL (SVG/PNG, ≤ 8 KB) or a path inside the app's package. |
| `iconMotion?` | `string` | The same icon as it moves: a `data:` GIF, PNG, WebP or SVG, ≤ 48 KB. Mini plays it in place of `icon` on the selected row and draws `icon` everywhere else, and always with motion reduced, so give both, and only on the row in front. |
| `url?` | `string` | Tabs: the page URL (shown as the domain). |
| `group?` | `{ id: string; title: string; color?: string; }` | Arc folder / Stacks pile. |
| `parentId?` | `string` | Opener (lineage); agent tabs nest under their chat. |
| `from?` | `KinLink[]` | Where this entry came from (Kin): at most 3 links, newest first, the opener first when there is one. Ids only. Never published for a private row. Additive: a shell without Kin ignores it. See `checkEntryKin`. |
| `pinned?` | `boolean` | Show among favourites. |
| `archived?` | `boolean` | The app put it away for good, as an archived session (added 2026-12-26, additive): the sidebar and the home page leave the row out, and Mini's search still finds it. The open row shows whatever this says. Never put on a row that needs the person. |
| `openedAt?` | `number` | Milliseconds. Day places entries on its time spine. |
| `lastActiveAt?` | `number` | Milliseconds; the Day layout places entries on its time spine. |
| `snoozedUntil?` | `number` | Hidden until then; Day's "Later" section. |
| `snoozeRepeat?` | `SnoozeRepeat` | The row comes back again and again at a time of the day (`at`, `HH:MM`), on `days` (0 is Sunday; none: every day) or once a month on `monthDay`. Never kept on a redacted row. Absent: it does not repeat. |
| `snoozeChange?` | `{ latest: boolean; }` | The snoozed row comes back when its page changes; `latest`: at `snoozedUntil` at the latest, by the person's own choice. |
| `time?` | `{ start: number; end: number; }` | When what the row stands for takes place (a live session, a meeting): Unix milliseconds, `end` after `start`. Mini says it in words that stay true while the app is closed ("On now, 12 min left", "In 5 min"), so the app's own words leave it out. Never kept on a redacted row. Absent: no set time. |
| `about?` | `{ line?: string; points?: string[]; }` | What the thing came to, in the app's words: `line` is one short line ("3 decided, 5 actions", cut to 120 characters), `points` at most 12 of what was decided or is to be done, one line each (cut to 160). It is not drawn on the row: Mini's search finds a session by it and shows it, and the home page says the line, also while the app is closed. Never kept on a redacted row. |
| `state?` | `{ active?: boolean; loading?: boolean; audible?: boolean; sharing?: boolean; agent?: boolean; unread?: boolean; asks?: boolean; badge?: number \| string; }` | `asks` (added 2026-12-16, additive): the agent in this row waits on the person's answer, as opposed to `unread` alone, which also covers a turn that ended while nobody looked. Absent: the app does not say. |
| `thumbnail?` | `string` | `data:` URL ≤ 64 KB (Stacks piles). |
| `spark?` | `{ values: number[]; max?: number; tint?: "accent" \| "ok" \| "warn" \| "danger"; label?: string; }` | A live mini-chart on the row: 2 to 60 numbers (not negative); the top of the box is `max` (default the largest). |
| `order?` | `number` | Publish a stable order on tab rows to keep them in app order as focus moves. When the automatic Thread lens selects Tabs, Mini gives the focused app a compact sidebar with a Workspace toggle. An explicit lens choice takes precedence. |
| `private?` | `boolean` | `true`: this row holds private data and is shown as a neutral placeholder while Mini is locked or Presenting. `false`: it may show. Absent: follows the app's `shell.sidebar` `privacy` declaration (`private` or nothing = public). |
| `actions?` | `{ id: string; label: string; destructive?: boolean; hint?: string; }[]` | Context menu items; picking one sends `sidebar.action {id, action}`. `hint` (added 2026-12-18, additive): the key the app already binds to the row, as text of at most 24 characters (for example "⌘D"); the menu draws it beside the label and never acts on it. Blank or not text: dropped. |
<!-- sdk:end -->

## mini.island

For the Voice Island app only today: other apps' `island.mode` requests are dropped.

<!-- sdk:begin mini.island -->
| Member | What it does |
| --- | --- |
| `mini.island.onState(listener: (e: IslandStateEvent) => void): () => void` | Presenter: every `island.state` message from the shell (the ordered activity list). Returns the unsubscribe function. |
| `mini.island.dock(w: number, h: number): void` | Presenter: the size (CSS px) wanted in the middle of the top band while at rest; the shell clamps it. `0, 0` hides it. |
| `mini.island.act(op: "action" \| "open" \| "dismiss", key: string, action?: string): void` | Presenter: the person pressed an action, opened an entry, or dismissed it. The shell routes it to the owning app. |
| `mini.island.hold(phase: IslandHoldPhase): void` | Presenter: the pill is being pressed and held (`ISLAND_HOLD`). A gesture only: no position, key or entry. Send it only while the last `island.state` said `hold: true`; the shell then keeps the island where it is while pressed and, once held, opens its control centre. Anything else is ignored. |
| `mini.island.mode: IslandMode` | The mode last reported by the shell (`rest` until it says otherwise). |
| `mini.island.info: IslandModeEvent \| null` | The last message the shell sent, with the rectangles; null before the first. |
| `mini.island.setMode(mode: IslandMode): Promise<IslandModeEvent>` | Ask for a mode. Resolves with the shell's first answer (`start`, or `end` when nothing had to move, or `refused`). |
| `mini.island.on(listener: (e: IslandModeEvent) => void): () => void` | Every `island.mode` message from the shell (answers and unsolicited ones). Returns the unsubscribe function. |
<!-- sdk:end -->

## mini.status, mini.intents and mini.widgets

**New.** These follow CONTRACT § 5 (top-bar status items), § 3.8 and § 3.7. They exist in the SDK; whether a given host honours them depends on its version (see [Integrating with Mini](integrating.md)).

<!-- sdk:begin mini.status -->
| Member | What it does |
| --- | --- |
| `mini.status.set(item: StatusItem): Promise<void>` | Show or replace this app's status item. |
| `mini.status.clear(): Promise<void>` | Remove it. |
| `mini.status.onClick(fn: () => unknown): () => void` | The person clicked the item (no menu). Returns an unsubscribe function. |
| `mini.status.onMenu(fn: (id: string) => unknown): () => void` | The person picked a menu item. |
<!-- sdk:end -->

<!-- sdk:begin type:StatusItem -->
| Field | Type | Notes |
| --- | --- | --- |
| `icon` | `string` | A kit icon name (`download`, `mic` …) or a data: image ≤ 8 KB. |
| `text?` | `string` | ≤ 40 characters. |
| `tooltip?` | `string` | Hover text. |
| `progress?` | `number` | 0..1 |
| `tint?` | `WidgetTint` | `accent`, `agent`, `ok`, `warn` or `danger`. |
| `menu?` | `{ id: string; label: string; }[]` | A menu instead of a plain click: picking one sends `command status.menu {id}`. |
<!-- sdk:end -->

<!-- sdk:begin mini.intents -->
| Member | What it does |
| --- | --- |
| `mini.intents.send<K extends StandardIntent \| (string & {})>(req: IntentRequest<K>): Promise<IntentResult>` | Ask the shell to hand `data` to an app that handles `intent`. Resolves when it was delivered, cancelled or failed. |
| `mini.intents.initial(): IntentDelivery \| null` | The intent this view was opened with, if any (also delivered to `mini.on("intent")`). |
<!-- sdk:end -->

<!-- sdk:begin type:IntentResult -->
| Field | Type | Notes |
| --- | --- | --- |
| `ok` | `boolean` | True when a handler took it. |
| `handler` | `string \| null` | The chosen handler's id, or null. |
| `output?` | `unknown` | What an action handler returned. |
| `error?` | `MiniError` | Why it failed. |
| `status?` | `"none" \| "ok" \| "opened" \| "cancelled" \| "denied" \| "pending" \| "error"` | `ok`, `opened`, `cancelled`, `denied`, `pending`, `error` or `none` (no handler installed). |
<!-- sdk:end -->

<!-- sdk:begin mini.widgets -->
| Member | What it does |
| --- | --- |
| `mini.widgets.list(): Promise<WidgetInfo[]>` | Every installed app's widgets in the current context. Needs `actions.invoke` (or the shell). |
| `mini.widgets.data(widget: Pick<WidgetInfo, "action">, input?: unknown): Promise<WidgetData>` | Run a widget's action and return its checked `WidgetData` (throws `invalid_input` when it is not valid). |
| `mini.widgets.update(widget: string, data: WidgetData, input?: Record<string, unknown>): Promise<{ accepted: boolean; reason?: "hidden" \| "rate_limited"; }>` | Push new `WidgetData` for one of THIS app's widgets (AK19). The host checks it like a pulled result (at most 50 KB), accepts it at most once per 5 s per widget, and drops it while the widget is not on screen. Answers `{accepted, reason?}` where `reason` is `hidden` or `rate_limited`. In a worker use `ctx.widgets.update(widget, data)`. |
| `mini.widgets.read(app: string, widget: string, opts?: { input?: Record<string, unknown>; force?: boolean; }): Promise<WidgetState>` | The state of one widget instance through the host's widget runtime (budgets, stale, paused). Needs `actions.invoke` (or the shell). |
| `mini.widgets.watch(holder: string, keys: { app: string; widget: string; input?: Record<string, unknown>; }[]): Promise<void>` | Say which widgets this holder shows now (an empty list: none). Only widgets on screen refresh. |
| `mini.widgets.resume(app: string, widget: string, input?: Record<string, unknown>): Promise<WidgetState>` | The shell and the CLI only: resume a paused widget. |
| `mini.widgets.usage(): Promise<WidgetUsage>` | The shell and the CLI only: what each widget costs. |
| `mini.widgets.suggest(s: { widget: string; reason: string; until?: number; level?: "glance"; }): Promise<{ accepted: boolean; reason?: string; }>` | Suggest one of THIS app's widgets to the person (AK10, CONTRACT § 3.7 "Suggestions"). The shell decides whether to show it: on the Suggested shelf of the Widget Gallery and the Dashboard, never as a pop-up, and never while locked or Presenting. `reason` is what the person reads (at most 80 characters, no data of theirs); `level` is `glance` and is the only level accepted. Limits: 3 a day and 1 an hour per app, one visible at a time, 6 a day across all apps, and a suggestion dismissed twice is dropped. Nothing is added without a click. Answers `{accepted, reason?}`; a dropped suggestion says why in words. |
<!-- sdk:end -->

## Worker context

In `src/worker.ts` the default export is an action table, built with `defineWorker` so the compiler checks inputs and outputs against your action map.

```ts
import { defineWorker } from "@mini/sdk/worker";

export type Actions = { "notes.count.v1": { input: Record<string, never>; output: { n: number } } };

export default defineWorker<Actions>({
  async "notes.count.v1"(_input, ctx) {
    const keys = await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: "note:" });
    return { n: keys.keys.length };
  },
});
```

<!-- sdk:begin type:WorkerCtx -->
| Field | Type | Notes |
| --- | --- | --- |
| `actor` | `Actor` | Who called: `user`, `app`, `agent`, `external` or `system`. |
| `context` | `Context` | The context the call runs in. |
| `task?` | `string` | Agent/run id when called by an agent. |
| `deadlineAt?` | `number` | Absolute wall-clock deadline of this invocation, in milliseconds since epoch. |
| `cap` | `<T = any>(capability: string, op: string, args?: unknown) => Promise<T>` | Call a capability you declared in the manifest: `ctx.cap("storage.kv", "get", { key })`. |
| `capStream?` | `(<T = any>(capability: string, op: string, args?: unknown) => AsyncIterableIterator<T>)` | The same call as `cap`, read as it comes: `for await (const chunk of ctx.capStream("model", "complete", req))`. `cap` waits for the whole stream. Leaving the loop stops the host's side. An op that answers one value gives that one value. At most 8 at once. Absent on a Mini from before it. |
| `invoke` | `<T = unknown>(action: string, input?: unknown) => Promise<T>` | Invoke another action (yours or another app's) through the dispatcher. Resolves to the action's **output** (`const { id } = await ctx.invoke<{ id: string }>("notes.create.v1", { text })`); a denial rejects with an `Error` whose `code` is the contract error code, and a decision that does not come in time rejects with `code: "timeout"` and `detail.request` (CONTRACT § 6). Pass the output type as the type argument; it is `unknown` otherwise. |
| `log` | `(...args: unknown[]) => void` | Write to the host log (never log secrets). |
| `settings` | `Record<string, unknown>` | The person's saved settings merged over the manifest defaults; secrets are included. |
| `widgets?` | `{ update(widget: string, data: unknown, input?: Record<string, unknown>): Promise<{ accepted: boolean; reason?: "hidden" \| "rate_limited"; }>; }` | Widgets (AK19). Always present in the host; optional here so test doubles of a `ctx` need not provide it. |
<!-- sdk:end -->

- `ctx.cap` passes the capability's result through unchanged: `storage.kv/get` resolves to `{value}`, not the bare value. A streaming op such as `model/complete` resolves to an **array of chunks**. A host error rejects with an `Error` that has `code` and `detail`.
- `ctx.invoke` resolves to the called action's **output** and rejects with the error `code` if the call is denied; if a person has not decided within the remaining time it rejects with `code: "timeout"` and `detail.request`. Pass the output as the type argument: `ctx.invoke<{ id: string }>("notes.create.v1", { text })` (see [the FAQ](faq.md#why-does-ctxinvoke-not-return-the-status)).
- Limits: 30 seconds per call (up to 10 minutes with `timeoutMs`), 64 MB heap, no DOM, no `fetch`, no Node, no direct filesystem. The worker must be one module with no imports; the Vite preset bundles it and fails the build otherwise.
- Throw an `Error` with a message that makes sense to a person: it reaches them as written.

## Errors

Everything that fails throws a `MiniApiError` with `code`, `message`, `status` and `detail`. Show `error.message` to people and branch on `error.code`; use `isMiniError(e)` to narrow.

<!-- sdk:begin type:ErrorCode -->
`"unauthenticated"` · `"forbidden"` · `"not_found"` · `"invalid_input"` · `"capability_not_declared"` · `"capability_not_granted"` · `"denied_by_rule"` · `"request_expired"` · `"request_denied"` · `"conflict"` · `"unsupported_role"` · `"worker_error"` · `"timeout"` · `"upstream_error"` · `"rate_limited"` · `"internal"`
<!-- sdk:end -->

Three more codes are raised by the SDK itself: `not_in_mini` (no shell around the page, or it never answered), `not_ready` (you used `mini` before `await mini.ready()`) and `network_error` (the host is unreachable). `timeout` is also raised client-side when a bridge request or an approval wait runs out.

## Types you will meet

<!-- sdk:begin type:Context -->
| Field | Type | Notes |
| --- | --- | --- |
| `account?` | `string` | The connected portal account, for organisation contexts. |
| `org?` | `string` | The organisation id. |
| `workspace` | `string` | The workspace id (`local:ws_...` or `acct_.../ws_...`). |
| `project?` | `string` | The project id, when working inside a project. |
<!-- sdk:end -->

<!-- sdk:begin type:Actor -->
| Variants |
| --- |
| `{ kind: "user"; }` |
| `{ kind: "app"; appId: string; }` |
| `{ kind: "agent"; runId: string; appId: string; }` |
| `{ kind: "external"; agentId: string; name: string; }` |
| `{ kind: "system"; }` |
<!-- sdk:end -->

<!-- sdk:begin type:InvokeResponse -->
| Variants |
| --- |
| `{ status: "ok"; output: unknown; invocation: string; }` |
| `{ status: "pending"; request: string; expiresAt: number; invocation: string; }` |
| `{ status: "denied"; error: MiniError; invocation: string; }` |
<!-- sdk:end -->

<!-- sdk:begin type:Slot -->
`"full-page"` · `"pane"` · `"dock"` · `"sidebar-panel"` · `"topbar-island"` · `"window"` · `"settings-page"`
<!-- sdk:end -->

<!-- sdk:begin type:SideEffect -->
`"none"` · `"local"` · `"external"` · `"destructive"`
<!-- sdk:end -->

<!-- sdk:begin type:CapabilityId -->
`"storage.kv"` · `"storage.docs"` · `"storage.person"` · `"host.fs"` · `"host.git"` · `"host.pty"` · `"host.process"` · `"net.fetch"` · `"host.webview"` · `"vault"` · `"model"` · `"condense"` · `"actions.invoke"` · `"notify"` · `"portal.api"` · `"shell.views"` · `"activity.read"` · `"browser.data"` · `"schedule"` · `"speech"` · `"device.microphone"` · `"shell.sidebar"` · `"host.service"` · `"host.metrics"` · `"system.read"` · `"collab.messages"` · `"channels.read"` · `"channels.send"` · `"host.desktop"` · `"skills.write"` · `"shell.launcher"` · `"shell.settings"` · `"web.pdf"` · `"net.listen"` · `"web.data"` · `"web.api"` · `"shared.data"`
<!-- sdk:end -->

## The Vite preset

```ts
// vite.config.ts
import { defineMiniApp } from "@mini/sdk/vite";
export default defineMiniApp({ root: import.meta.dirname });
```

| Option | Meaning |
| --- | --- |
| `root` | The app folder, the one holding `manifest.json`. Pass `import.meta.dirname` |
| `worker` | Worker source relative to `root`. Default `src/worker.ts` (or `.js`) when it exists |
| `vite` | Extra Vite config merged over the preset |

`vite build` writes `dist/manifest.json`, `dist/icon.svg`, `dist/ui/` (with a relative base, so it works from any path) and `dist/worker.js`. It fails when the manifest is invalid, when a `handler: "worker"` action is declared with no `src/worker.ts`, when the worker has an `import`, or when `worker.js` does not export an action the manifest routes to it.

## The bridge, for reference

`mini.ui` and friends wrap these messages. You rarely need them, but they are what the shell validates (every message carries `"mini": 1`; text is limited to 200 or 500 characters; at most 30 menu items).

| App to shell | Fields |
| --- | --- |
| `hello` | `id?` (answered with `init`) |
| `setTitle` | `title`, `subtitle?` |
| `island` | `state`, `text`, `progress?` |
| `openView` | `app?`, `view`, `slot?`, `params?`, `context?`, `beside?` |
| `toast` | `text`, `action?` |
| `contextMenu` | `id?`, `items`, `x?`, `y?` |
| `requestRect` | `id?` |
| `occlude` | `on` |
| `intent.send` | `id`, `intent`, `data`, `choose?`, `beside?`, `to?` (**New**) |
| `commandResult` | `re`, `output?`, `error?` |

| Shell to app | Fields |
| --- | --- |
| `init` | `hostUrl`, `token`, `app`, `view`, `context`, `theme`, `settings` |
| `theme`, `context`, `settings`, `visibility`, `rect`, `slot`, `token` | the new value |
| `command` | `name`, `args`, `task?`: UI actions, `toast.action`, `view.params`, sidebar commands, `status.click`, `status.menu` |
| `lifecycle` | `state`: `active`, `hidden` or `discarding` (**New**) |
| `intent.result` | `re`, `ok`, `handler`, `output?` (**New**) |
