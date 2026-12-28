# Integrating with Mini

A Mini app is more than a window. It can put things in Mini's sidebar, show live activity at the top, hand content to other apps, offer cards to the Dashboard, and open itself in its own window. In every case **you send data and Mini draws it**: you never reach outside your iframe, and the person gets a consistent result in whichever layout they chose.

| Surface | Use it for | You send | Needs |
| --- | --- | --- | --- |
| [Sidebar](#the-sidebar) | "Jump back to" items: recent chats, pinned notes | `mini.sidebar.set` | `shell.sidebar` |
| [Island](#the-island) | Something is happening: sync, upload, a run | `mini.ui.island` | `notify` |
| [Status item](#status-items) | A small standing indicator: a count, a recording dot | `mini.status.set` | `notify` |
| [Intents](#intents-send-to) | Receive or send content: "send this link to...", "make a note" | `mini.intents.send` and manifest `intents` | nothing to send, nothing to receive |
| [Widgets](#widgets-on-the-dashboard) | A card on the Dashboard | An action returning `WidgetData` | manifest `widgets` |
| [Windows](#windows) | A view in its own native window | `mini.ui.openView({slot: "window"})` | nothing |
| [Lifecycle](#visibility-and-lifecycle) | Be quiet when hidden, save before you are dropped | `mini.on("visibility" \| "lifecycle")` | nothing |

All snippets below run in a view after `await mini.ready()`. They are type-checked in the **Capability Tour** example (`developer/examples/cap-tour/src/integration.ts`).

## The sidebar

Declare `shell.sidebar`, then publish a list of entries. Mini decides how they look (grouped, flat, as a rail) and sorts them; you provide an `id`, a `title`, and optionally a `subtitle`, `lastActiveAt` and a few context-menu `actions`. Entries are per workspace. Use `set` to replace your whole list, `upsert` to add or change a few, and `remove` to drop some. For something that takes place at a set time, send `time: {start, end}` (milliseconds) and leave the time out of the `subtitle`: Mini says "In 5 min" or "On now · 12 min left" before it and keeps that true while your app is closed. When the thing has come to something, say it in `about: {line, points}` ("3 decided, 5 actions", and the decisions themselves): it stays off the row, and Mini's home page says the line.

```ts file=examples/cap-tour/src/integration.ts region=sidebar
// Publish what the person may want to jump back to. Mini draws the sidebar; you only send entries.
void mini.sidebar.set([
  { id: "plan", kind: "item", title: "Plan the launch", subtitle: "Edited 2 min ago", lastActiveAt: Date.now(), actions: [{ id: "archive", label: "Archive" }] },
]);
// A click arrives as a command; the first listener that returns a value answers it.
mini.sidebar.on("activate", ({ id }) => { mini.ui.setTitle(`Opened ${id}`); return { opened: true }; });
mini.sidebar.on("action", ({ id, action }) => ({ done: action === "archive" && id.length > 0 }));
```

A click arrives as the command `sidebar.activate`; a menu choice as `sidebar.action`. The first listener that returns a value answers it. If you do nothing, Mini opens your app's main view. You can also publish from a worker (`ctx.cap("shell.sidebar", "set", {entries})`), which is how Notes keeps its pinned notes in the sidebar even when its window is closed (see [Capabilities](capabilities.md#shellsidebar)).

Keep the list short and meaningful (tens, not thousands), keep titles short, and remove an entry when the thing it points to is gone.

## The island

The island is the strip at the top of the window that shows live activity. Use it for something that has a start, a middle and an end.

```ts file=examples/cap-tour/src/integration.ts region=island
// Live activity in the top band. Use a short state word and keep the text to a few words.
mini.ui.island("working", "Syncing 3 of 8", 3 / 8);
mini.ui.island("done", "Sync finished");
mini.ui.island("rest", ""); // clears the entry
```

`state` is one of `needs`, `listening`, `working`, `done`, `admin` or `rest`; the island shows the most urgent entry first (`needs` before `working` before `done`). `text` is a few words, not a sentence; the optional third argument is progress from 0 to 1. Send the state `rest` with empty text to clear your entry. The island is for the person's attention: do not use it for things that finish in under a second, and always finish what you started (`done`, or clear it).

### Activities (typed, with actions)

**New.** For work that has a title, a progress or a countdown and something the person may want to do about it (pause, cancel, open), start an **activity** instead of a bare state. The shell shows up to three at once, ordered by `priority` and then by start time, and a press on one opens its card.

```ts
const a = await mini.activities.start({
  id: "sync", kind: "progress", title: "Syncing photos", progress: 0.1,
  actions: [{ id: "pause", label: "Pause" }],
});
await a.update({ progress: 0.5 });
mini.activities.onAction(({ action }) => action === "pause" && pause()); // a press comes back to your app only
await a.end({ final: { title: "Synced", tint: "ok" } });          // the last words stay for a few seconds
```

`kind` is one of `progress`, `timer`, `recording`, `media`, `agent`, `download`, `call`, `generic`. Only `id`, `kind` and `title` are required; the limits are in `docs/CONTRACT.md` § 3.11. Use `endsAt` for a countdown and leave `progress` out when you do not know it (the island shows an indeterminate bar). Keep private text out of `title`: the island is visible to anyone looking at the screen.

On a host that is older than your app, `mini.activities` falls back to `notify/island` (title and progress only, no actions), so the same code runs everywhere. The old `mini.ui.island` keeps working and appears as an activity too.

**Steps.** Work of known steps can say so: `steps: { total: 4, done: 1, labels: ["Read", "Sort", "Copy", "Tidy up"] }` (2 to 12 steps, labels optional). Mini's page "In progress" draws them in a row. Send `progress` or a `subtitle` like "Step 2 of 4" beside it, since an older Mini drops `steps`.

**When Mini starts again.** Your entries come back. A countdown goes on by itself. Work (a copy, a download, a run) is dimmed with when it was last heard of, and has no buttons, until your app starts or updates it again; after 30 minutes without a word Mini lists it as not finished. So start the entry again when your app takes the work up again. Give work a `staleAt` a little after the next update you expect, so a crash never looks like progress. End it with a `title` that says how it went: people read it for a day under "Ended lately". `dismissAfterMs: 0` ends it without a word there.

The **Island** app (`dev.mini.island`) draws activities. It is optional: without it, the shell's built-in island shows the same ones. Apps never talk to the Island or to each other; see `docs/INTEGRATION.md` (how Mini apps work together) for the `provides` / `consumes` rules if your app offers or uses an interface.

Your app can also **own an island card** by offering a view in the `topbar-island` slot, a small card (a now-playing strip, a timer) drawn in the band. Design it for a very small height and let the shell decide when it is visible. A view in this slot that must keep running while hidden (a voice session) sets `keepAlive: true`; the shell then mounts it as a one-pixel frame.

### Island takeover

A view can ask for the whole band (`bar`) or the whole content area (`stage`) with `mini.island.setMode`, as the voice assistant does. Version 1 honours this **only for the Island app** (`dev.mini.island`; until the migration finishes, also `dev.mini.voice-island`); every other app's request is dropped. The SDK member is documented in the [SDK reference](sdk-reference.md#miniisland) so you can read how it works, but do not plan an app around it. To get a voice-like moment in the island, start an activity of kind `recording` or `agent` instead.

## Status items

**New.** An app can show at most one small item at the right of the top band: a download count, a recording dot, a sync state. The shell shows up to four items from all apps, most recent first, with the rest behind an overflow menu, so keep yours useful or clear it.

```ts file=examples/cap-tour/src/integration.ts region=status
// At most one small item in the top band's right side (new: needs a host that has notify/status).
void mini.status.set({ icon: "download", text: "2", tooltip: "2 downloads running", progress: 0.4, menu: [{ id: "cancel", label: "Cancel all" }] });
mini.status.onClick(() => mini.ui.openView({ view: "main" }));
mini.status.onMenu((id) => { if (id === "cancel") void mini.status.clear(); });
```

`icon` is a kit icon name, `text` a few characters, `tint` one of `accent`, `agent`, `ok`, `warn`, `danger`. Clicks arrive through `onClick`; a menu choice through `onMenu`. Call `clear()` when there is nothing to show. Treat the status item as an extra and never the only way to see something important: a Mini that predates it will refuse the call, so catch the error.

## Intents (send to ...)

**New.** Intents let apps hand content to each other without knowing who handles it, the way a share sheet works. A sender asks for an intent by name. Mini lists the installed apps that declared it, shows a native chooser with their icons, remembers "Always use this" per intent, delivers the data, and tells the sender how it went. **The sender never learns which apps are installed.**

### Sending

```ts file=examples/cap-tour/src/integration.ts region=intents
// Hand a link to whichever app handles share.url. You never learn which apps are installed.
void mini.intents.send({ intent: "share.url", data: { url: "https://example.com/post", title: "A good read" } }).then((r) => {
  if (r.ok) mini.ui.toast("Sent");
  else if (r.status !== "cancelled") mini.ui.toast(r.error?.message ?? "Nothing could take that.");
});
// Receive: a view named by a manifest intents[].view gets the data here, at open and on later hand-offs.
mini.on("intent", ({ intent, data }) => { if (intent === "create.note") mini.ui.setTitle(String((data as { text?: string }).text ?? "")); });
```

Add `beside: true` when the person will want both at once, such as a preview beside the text it comes from. After a press in your view, and when the window has room for one more pane, the view opens next to yours. When several panes already fill the window, another one gives its place, never yours. With room for only one pane it opens in front, and an older Mini ignores it.

`mini.intents.send` resolves with `{ok, status, handler, output?, error?}`. `status` is `ok` (an action handler ran), `opened` (a view handler took it), `cancelled` (the person closed the chooser, which is not an error), `denied` (a rule or the person said no), `pending`, `error`, or `none` when nothing is installed that handles the intent. Handle `none` and `error` with a plain message. Delivery to an action runs as **your app** through the dispatcher, so the receiver's rules and approvals apply.

### Receiving

Declare what you handle in the manifest, pointing at one of your own actions (run headless) or one of your own views (opened with the data):

```json
"intents": [
  { "intent": "share.url", "title": "Save to Notes", "action": "notes.create.v1", "map": { "text": "$.url" } },
  { "intent": "ask.agent", "title": "Ask the Agent", "view": "panel" }
]
```

For an **action** handler, `data` is the action's input; use `map` to rename fields (`"$.path"` into the data, a template such as `"{$.title}\n{$.url}"`, or a literal). For a **view** handler, the view opens with `params: {intent, data}`, and later hand-offs to the same open view arrive as the `intent` event shown above. Always validate `data`; it comes from another app.

The handler is an ordinary action; the Capability Tour's one keeps the last text it was sent:

```ts file=examples/cap-tour/src/worker.ts region=receive
// An intent handler is an ordinary action. The manifest's "intents" entry points at it, and "map" renames the
// sender's data into this input. Validate it anyway: it comes from another app.
async "captour.receive.v1"(input, ctx) {
  if (typeof input?.text !== "string" || !input.text.trim()) throw new Error('"text" must be some text');
  await ctx.cap("storage.kv", "set", { key: "received", value: { text: input.text, title: input.title ?? null, at: Date.now() } });
  return { saved: true, length: input.text.length };
},
```

The host already checks `data` against the shape of the standard intents (`create.note` needs a non-empty `text`, `share.url` an absolute URL that is not `javascript:`), and refuses anything over 3 MB. Your own intents only need to be an object, so check the rest yourself.

When an action makes something the person may want to see, say which view shows it. After the send, Mini says "Sent to Notes" with an **Open** that opens it:

```json
{ "intent": "create.note", "title": "New note", "action": "notes.create.v1", "result": { "view": "main", "params": { "noteId": "$.id" } } }
```

`result.params` values are written like `map`'s, but read from your action's **output**. If a value is missing there, no Open is offered. The app that sent it is not told.

### Standard intents

| Intent | `data` |
| --- | --- |
| `share.text` | `{text, title?}` |
| `share.url` | `{url, title?, excerpt?}` |
| `share.file` | `{path}` (a `host.fs` path) or `{name, mime, base64}` (up to 2 MB) |
| `open.url` | `{url}`. For a website, Mini shows the whole address and asks the person each time. `window.open` and `target="_blank"` open nothing in an app you add to Mini |
| `create.note` | `{text, title?}` |
| `create.task` | `{title, notes?, due?}` |
| `create.event` | `{title, notes?, start?, end?, url?}` (`start` and `end`: unix ms or a local ISO string such as `2026-12-28T10:00`, or `2026-12-28` for a whole day, with `end` the last day; `url` is http or https) |
| `ask.agent` | `{prompt, attachments?: [{kind, title, text?, url?}]}` |

### The way back

`share.text`, `share.url`, `create.note`, `create.task`, `create.event`, `ask.agent` and `focus.start` may also carry `back: {view, params}`: the view params that open the thing again in **your** app. Keep it to ids (at most 4 KB of JSON), never content.

```ts
await mini.intents.send({ intent: "create.event", data: { title: note.title, back: { view: "main", params: { noteId: note.id } } } });
```

When you receive one, read it with `parseIntentBack` and open it only in the app Mini named as the sender (`from`), never one named in the data. Say where the thing came from, and let the person go back to it (`openView` needs `shell.views`):

```ts
const back = parseIntentBack(data.back);
if (from && back) mini.ui.openView({ app: from, view: back.view, params: back.params });
```

An older app may send none, so the thing must stand on its own without it.

### Add to a task

**New.** Let people put a link to something in your app on a task. Send `task.link`; Board asks which task, and the task then opens your thing again with the view params you gave. You need no extra permission.

```ts
import { TASK_LINK_ICON, TASK_LINK_LABEL, taskLink } from "@mini/sdk/taskLink";

// A menu row with TASK_LINK_LABEL ("Add to a task…") and TASK_LINK_ICON:
await mini.intents.send(taskLink(row.name, { view: "main", params: { rowId: row.id } }));
```

Send ids only, at most 1 KB of plain JSON: Board refuses more. The link is kept on this device and only the person who added it sees it. To show which tasks a thing is on, call `teamboard.work.tasks.v1` (with `actions.invoke`) with `{ back }`, the same `{view, params}`: it answers only for your own app's things.

### Open a note, a task or an event

**New.** Send `show.note`, `show.task` or `show.event` with `{ id }`, and Notes, Board or Schedule opens that very thing. You need no extra permission. For an event that repeats, the id is the event's id, an `@` and the day: `e12@2026-12-28`. If your app keeps notes, tasks or events, declare the same intent with a view and read the id with `shownId` from `@mini/sdk/showItem`.

**New.** A row that `shared.data` gave you from an app made in Builder opens in that app: send `show.record` with `{ set, id }` and `to` set to the app's id, right after a press. Mini opens that app alone, never another in its place.

Your own intents use a vendor prefix: `acme.invoice.create`. The chooser lists handlers installed in the current context.

## Widgets on the Dashboard

**New.** A widget is **data, not a frame**. You declare it in the manifest and back it with one of your own actions, `sideEffect: "none"`, that returns `WidgetData`. The Dashboard calls it (on a timer, on focus and on demand) and draws the result with Mini's own components, so twenty widgets cost no extra iframes and all look alike. People can also make their own widgets from any `none` action of any app, with no code.

```json file=examples/water/manifest.json lines=52-71
  "widgets": [
    {
      "id": "today",
      "title": "Water today",
      "description": "What you have drunk today, against your goal",
      "action": "water.widget.today.v1",
      "sizes": ["s", "m"],
      "defaultSize": "s",
      "refreshSec": 300
    },
    {
      "id": "week",
      "title": "Water this week",
      "description": "A bar for each of the last days",
      "action": "water.widget.week.v1",
      "sizes": ["m", "l"],
      "defaultSize": "m",
      "refreshSec": 600,
      "input": { "type": "object", "properties": { "days": { "type": "integer", "minimum": 3, "maximum": 14, "default": 7 } } }
    }
```

The action returns plain data. This is the Water example's "today" card:

```ts file=examples/water/src/core.ts lines=26-40
}

/** Widget data (CONTRACT § 3.7): a metric with a delta against yesterday. */
export function todayWidget(todayMl: number, yesterdayMl: number, goalMl: number) {
  const left = Math.max(0, goalMl - todayMl);
  return {
    kind: "metric" as const,
    title: "Water today",
    value: todayMl,
    unit: "ml",
    delta: { value: todayMl - yesterdayMl, good: todayMl >= yesterdayMl },
    caption: left === 0 ? "Goal reached" : `${left} ml to go of ${goalMl} ml`,
    updatedAt: Date.now(),
  };
}
```

`WidgetData` is one object with a `kind` and the fields that kind uses:

<!-- sdk:begin type:WidgetData -->
| Field | Type | Notes |
| --- | --- | --- |
| `kind` | `"list" \| "metric" \| "chart" \| "table" \| "markdown" \| "progress" \| "timeline" \| "empty"` | Which card to draw. Each kind uses the fields listed in the table below. |
| `title?` | `string` | Card title. Defaults to the widget's title. |
| `subtitle?` | `string` | A short line under the title. |
| `updatedAt?` | `number` | When the data was computed, in milliseconds since the epoch. |
| `endsAt?` | `number` | When what this widget counts down to comes (ms): the end of what is running, or the start of what is next. Mini then keeps the time left in `subtitle`, `value`, `progress` and `glance.text` right by itself, from the clock, without running your action again. Still write them as of now ("12 min left", "8 min to go"): an older Mini shows them as they are. Leave it out while paused. |
| `value?` | `string \| number` | metric. On a chart, `value` is the figure above it, like a week's total; without one it is the newest point. On a list, the whole count when `items` holds only the first rows ("+14 more"); with a `unit`, and on a timeline, a figure of its own instead ("12", "days to go" as the subtitle). An empty text ("") shows no figure, for rows that nobody counts (settings): the subtitle stands in its place. |
| `unit?` | `string` | Unit shown next to a metric value, such as `ml`. |
| `delta?` | `{ value: number; good?: boolean; }` | Change against a previous value; `good` says whether up is good news. |
| `caption?` | `string` | A line under a metric. |
| `items?` | `WidgetItem[]` | list, timeline |
| `series?` | `{ name: string; points: [number \| string, number][]; }[]` | chart |
| `chart?` | `"bar" \| "line" \| "area"` | Chart style for `series`: `line`, `bar` or `area`. |
| `columns?` | `string[]` | table |
| `rows?` | `(string \| number)[][]` | Table rows, one array of cells per row, in the order of `columns`. |
| `markdown?` | `string` | markdown (no HTML) |
| `progress?` | `{ value: number; max: number; label?: string; }` | Progress bar: `value` of `max`, with an optional `label`. |
| `days?` | `WidgetDays` | The last days (or the next ones) of what the widget is about, any kind. Where the rows on the card have days of their own, those are drawn instead. |
| `footer?` | `{ text: string; open?: WidgetOpen; }` | A line at the bottom; with `open` it is a link to a view. |
| `empty?` | `{ text: string; icon?: string; action?: WidgetAction; }` | `icon`: what stands beside the words; without it, the glance's icon. Use `check` only when all is done ("Nothing due today"), never for "Connect an account". |
| `actions?` | `WidgetAction[]` | Buttons for the widget as a whole, any kind, at most three: "Pause", "Lock now". The first is also offered in the menu bar. |
| `add?` | `WidgetAdd` | A box to type one line into, any kind. |
| `chosen?` | `WidgetChosen` | For a widget with `options`: what was chosen, in words for its title, or which chosen thing is not there any more. Only ever shown where the widget shows in full. |
| `private?` | `boolean` | `true`: the title, value, rows, series and text of the widget are redacted as a whole. `false`: they may show (AK9). |
| `glance?` | `{ text?: string; icon?: string; tint?: WidgetTint; }` | What the island, the top bar and a locked or shared screen show: an icon, a tint and at most 24 characters. Required in practice for `secret` widgets (AK9). |
<!-- sdk:end -->

Items and the clickable parts:

<!-- sdk:begin type:WidgetItem -->
| Field | Type | Notes |
| --- | --- | --- |
| `id?` | `string` | Stable id for the row. |
| `title` | `string` | The row's main line. |
| `subtitle?` | `string` | A second, quieter line. |
| `icon?` | `string` | A kit icon name. |
| `badge?` | `string` | A short label at the right, such as a count. |
| `time?` | `number` | Time the row refers to, in milliseconds since the epoch (used by `timeline`). |
| `tint?` | `WidgetTint` | Colour meaning: `accent`, `agent`, `ok`, `warn` or `danger`. |
| `clock?` | `string` | An IANA time zone ("Asia/Tokyo"): this row is a clock. Mini then keeps the time there in `badge`, how far it is from the reader's own in `subtitle` ("9 h ahead, tomorrow") and a sun or a moon where the row has no `icon`, without running your action again. When the first row is a clock its time is also the `value` (where you gave a text) and the glance. Still write them as of now for an older Mini. |
| `endsAt?` | `number` | When this row comes or ends (ms). Mini then keeps how long until then in `badge` ("12 min", "2 h 5 min", "3 days", "Now") and says the time itself before the `subtitle` ("Tomorrow 9:00 AM"), without running your action again. Still write `badge` as of now for an older Mini. |
| `since?` | `number` | Since when this row counts up (ms), like a stopwatch: Mini keeps the time passed in `badge` ("3:05"). Leave it out while paused. |
| `avatar?` | `WidgetAvatar` | Drawn in place of `icon` when present. A reader that does not know it draws the icon, so send both. A row marked `private` loses it when the widget is redacted. |
| `open?` | `WidgetOpen` | Click opens a view. |
| `action?` | `WidgetAction` | Button runs an action (normal rules apply). |
| `more?` | `WidgetAction[]` | Other things to do with this row, at most four ("Move to tomorrow"): a "More" menu on the row, opened by its button or a right click. |
| `days?` | `WidgetDays` | The last days of this row, as marks on its second line. The row's `subtitle` keeps its place when both do not fit. |
| `private?` | `boolean` | `true`: this item is replaced by a bar when the widget is redacted. `false`: it may show. Marking any item stops the whole-widget redaction (AK9). |
<!-- sdk:end -->

| `kind` | Draws | Uses |
| --- | --- | --- |
| `metric` | One big number with an optional change | `value`, `unit`, `delta`, `caption` |
| `list` | Rows with icon, title, subtitle, badge | `items` |
| `chart` | A line, bar or area chart | `series`, `chart` |
| `table` | A small table | `columns`, `rows` |
| `markdown` | Text, no HTML | `markdown` |
| `progress` | A bar against a maximum | `progress` |
| `timeline` | Items in time order | `items` with `time` |
| `empty` | A friendly empty state, with an optional button | `empty` |

Rules of thumb:

1. **Return quickly and cheaply.** A widget refreshes in the background. No network calls that can hang; read from your own storage, and cache what you must fetch.
2. **Always return something.** When there is nothing to show, return `{kind: "empty", empty: {text: "..."}}` with a next step, not an error.
3. **Make clicks do something.** `items[].open` opens one of your views; `items[].action` is a button that runs an action under the normal rules (so a destructive one will ask).
4. **Test the shape.** `checkWidgetData(output)` from `@mini/sdk` returns `null` when valid, or a sentence describing the first problem. See [Testing](testing.md#testing-widgets).
5. **Declare it even if the host is older.** A Mini without widgets installs the app and ignores the declaration. Your app does not break; it simply has no cards.

The Dashboard lists widgets with `GET /api/v1/widgets?context=current`.

## Windows

**New.** `openView` with `slot: "window"` puts a view in its own native window. A person can also choose **Open in new window** from a pane's menu, and move it back. `window` is always allowed for views that exist; you do not have to list it in `slots`.

```ts file=examples/cap-tour/src/integration.ts region=windows
// Open this view in its own native window (new). In `mini serve` it is a browser pop-up.
mini.ui.openView({ view: "main", slot: "window", params: { from: "toolbar" } });
```

Things that follow from this:

* The view keeps its own `instance`; its `params` arrive in `init.view.params` like any other open.
* Native pages (`host.webview`) a frame creates are placed in **that frame's window**.
* Closing the window closes the view, so save as you go.
* In `mini serve` (a browser) the window is a pop-up and may be blocked until the person clicks.

## Visibility and lifecycle

Mini does not reload your iframe when the person switches apps, panes, slots or layouts; frames stay alive and are moved and hidden. That keeps state, but a hidden frame should be quiet.

```ts file=examples/cap-tour/src/integration.ts region=visibility
// Hidden frames stay alive but quiet: stop timers and animation, refresh when you come back.
let timer: number | undefined;
const start = () => { timer ??= window.setInterval(() => void mini.cap("storage.kv", "get", { key: "tick" }), 5000); };
const stop = () => { if (timer !== undefined) { clearInterval(timer); timer = undefined; } };
mini.on("visibility", (visible) => (visible ? start() : stop()));
```

`visibility` is `true` when the frame can be seen. When it is `false`, stop timers, polling, animation and sockets you do not need, and refresh when it becomes `true` again. Mini also marks hidden frames `inert` so they cannot take focus.

**New.** Mini keeps up to six hidden frames alive (beyond the visible ones). When it needs the memory it discards the **least recently used** hidden frame: you first get `lifecycle` with `state: "discarding"` and **about 300 milliseconds** to save, and the view loads again from its own storage when the person returns.

```ts file=examples/cap-tour/src/integration.ts region=lifecycle
// `lifecycle` (new) tells you when the shell keeps the frame "active", puts it away "hidden", or is about to
// drop it ("discarding"). On "discarding" you have about 300 ms to save; the view reloads from storage later.
mini.on("lifecycle", ({ state }) => {
  if (state === "discarding") void mini.kv.set("draft", document.title);
});
```

| `state` | Meaning |
| --- | --- |
| `active` | Visible and in use |
| `hidden` | Alive, not visible. Be quiet |
| `discarding` | About to be removed. Save now |

Design for this: keep durable state in `storage.kv`, not only in memory, and restore it in `main`. A view that cannot rebuild its state (a live terminal, a recording in progress) may set `"keepAlive": true` on its view in the manifest to opt out of discarding; use it sparingly because it costs memory.

## Pop-ups over native pages

If your app uses `host.webview` and shows its own HTML (menus, a find bar, suggestions) over a native page, call `mini.ui.occlude(true)` while it is open and `mini.ui.occlude(false)` when it closes. Native pages draw above HTML; occlusion swaps them for a picture for a moment so your menu is visible. Kit `Popover`, `Dialog` and `Sheet` do this automatically. See [UI guidelines](ui-guidelines.md).
