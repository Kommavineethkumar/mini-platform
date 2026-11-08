# Widgets: where they go and what they cost

A **widget** is a small, live view of your app that Mini draws itself: a list of recent notes, a number, a short chart. It is data, not a frame. Your app returns [`WidgetData`](integrating.md#widgets-on-the-dashboard); Mini draws it in the sidebar, on the Dashboard or (for an administrator) in a team layout. Twenty widgets of one app load no iframe, and they keep showing data when your views are closed.

Use a widget for something worth a glance. Use a [status line](surfaces.md) for one line of text, and a view for anything the person works in.

## Declare one

```json
{
  "actions": [
    { "id": "notes.widget.recent.v1", "title": "Recent notes widget", "sideEffect": "none", "handler": "worker",
      "input": { "type": "object", "properties": { "limit": { "type": "integer", "minimum": 1, "maximum": 20 } } },
      "output": { "type": "object" } }
  ],
  "widgets": [
    {
      "id": "recent", "title": "Recent notes", "description": "The notes you edited last",
      "action": "notes.widget.recent.v1", "sizes": ["s", "m"], "defaultSize": "s", "refreshSec": 60,
      "placements": ["sidebar", "dashboard"],
      "preview": { "kind": "list", "title": "Recent notes", "items": [{ "title": "Meeting notes", "subtitle": "Agenda and follow-ups" }] }
    }
  ]
}
```

- **`placements`** says where the widget may go: `sidebar`, `dashboard` or `topbar`. Without it the widget is for the Dashboard only. The Widget Gallery will not place a widget where it lists no placement.
- **`preview`** is sample `WidgetData` of up to 8 KB. The Widget Gallery shows it, also for an app the person has not installed yet, so it must be static and believable. Mini never calls your action to draw a gallery card.
- **`detail`** (`{"view": "main", "params": {}}`) opens a view of your app when the widget is clicked; **`detailAction`** names a second `none` action that returns `WidgetData` for a sheet. Give at most one.
- **`needs`** lists capabilities a run of this widget may use. It can only be a subset of what your app declares. A widget with no `needs` can use whatever the app has.

## Where the data comes from

By default the widget's `action` is run by your worker. If the data does not need code, give a **`source`** instead of an `action`, and Mini fetches it without starting your worker:

```json
{ "id": "queue", "title": "Queue length", "source": { "kv": "queue.widget" }, "placements": ["sidebar"] }
```

`source` is exactly one of `{"action": "my.action.v1"}` (one of your own `none` actions), `{"action": "other.v1", "app": "dev.other.app"}` (another app's; you need `actions.invoke`), `{"kv": "key"}` (a key of your own storage that holds `WidgetData`; you need `storage.kv`) or `{"url": "https://api.example.com/status"}` (a GET on a host you declared for `net.fetch`).

Your worker can also **push** new data when something changes:

```ts
await ctx.widgets.update("recent", await recentWidget(ctx));   // in a worker
```

A push is checked like a pulled result, accepted at most once every 5 seconds per widget, and dropped while no placement is showing the widget. It is a nudge, not a stream: keep pulling working too.

## Output is redacted by Mini, not by you

Mini passes every widget's output through one function before drawing it, depending on who is looking (an unlocked Mini, Presenting mode, the lock screen, a team display). Say how sensitive the widget is with `privacy` and mark private parts of the data; see [Top-bar actions and widget privacy](top-bar-and-privacy.md).

## Budgets

The host runs widgets under budgets so one widget cannot slow Mini down. They are enforced for you; design inside them.

| Limit | Value |
| --- | --- |
| Processor time per refresh | 50 ms |
| Time per refresh | 5 seconds, then the run is cut off |
| Result size | 50 KB of JSON (over it is an error, not a truncation) |
| Worker memory | 16 MB |
| All of one app's widgets | 2 % of a processor core, over a minute |

The first overrun slows the widget to one refresh every 5 minutes. The third in a row **pauses** it: the person sees "Paused: used too much" and a Resume button, and Settings, Diagnostics lists every running widget with its measured cost. A clean run lifts the slowing. Pulls are made only while the widget is on screen.

A widget is always in one of these states: loading, ok, **stale** (older than two refresh periods: the last data stays, with "Updated 14 min ago"), error (with the message), paused, or off (your app is not installed or is switched off; the widget keeps its place). Write `empty` data with a plain sentence for "nothing yet" instead of failing.

## Check it

`mini app check` validates `placements`, `preview`, `detail`, `source` and `needs`, with the path of the problem, and notes a widget that ships no preview. Test your widget action as a pure function from your data to `WidgetData`, and check the result with `checkWidgetData` from `@mini/sdk`; test `preview` the same way, so the gallery never shows a card Mini cannot draw.
