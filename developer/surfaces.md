# Surfaces

A **surface** is a small place your app shows up in Mini, other than its own views: a line in the sidebar footer, a page inside Settings. You declare surfaces in the manifest; the person decides which are on; and each surface can use only the capabilities it lists, even when your app has more.

Use a surface when the app's job is to be glanced at (a usage line, a sync state) or to belong to Mini's own layout (a page under Settings). Use a view when the app needs its own window or pane.

## Declare them

```json
{
  "actions": [
    { "id": "sysmon.status.v1", "title": "Sidebar status line", "sideEffect": "none", "handler": "worker",
      "input": { "type": "object", "properties": {} } }
  ],
  "views": [
    { "id": "diagnostics", "title": "Diagnostics", "slots": ["full-page", "settings-page"] }
  ],
  "surfaces": [
    { "id": "status", "type": "status", "title": "Usage in the sidebar footer", "action": "sysmon.status.v1",
      "placement": ["sidebar-footer"], "defaultOn": true, "refreshSec": 5, "needs": ["host.metrics"] },
    { "id": "diagnostics", "type": "settings-page", "title": "Diagnostics", "view": "diagnostics",
      "section": "diagnostics", "defaultOn": true, "needs": ["host.metrics:manage"] }
  ]
}
```

The fields are in the [manifest reference](manifest.md#surfaces). Two rules matter most:

1. **A surface cannot need more than the app has.** `needs` is a list of capability ids your manifest also declares. Two capabilities can be narrowed: `system.read:cpu,mem` (only those fields) and `host.metrics:manage`. Anything else is listed whole. A need the app does not declare is an install error, and `mini app check` reports it before you publish.
2. **Every surface is optional for the person.** `defaultOn` is only a suggestion. Build the app so it works when every surface is off.

## The status line

A `status` surface names one of your own actions (`sideEffect: "none"`, `handler: "worker"`). Mini calls it every `refreshSec` seconds (2 to 3600, default 5) while the window is shown and Mini is not locked, and draws the answer:

```ts
return {
  text: "CPU 12% · 214 MB",   // 1 to 24 characters, one line
  icon: "cpu",                // a kit icon name
  progress: 0.12,             // optional, 0 to 1
  tint: "ok",                 // optional: accent, ok, warn, danger
  tooltip: "Mini is using 12% of one core and 214 MB of memory.",
  menu: [{ id: "diagnostics", label: "Open Diagnostics", view: "diagnostics" }],   // up to 5, each opens one of your views
};
```

An answer the shell cannot draw (text too long, progress outside 0 to 1) is an error, not a truncation, so test the longest line you can produce. Mini asks the host, and the host runs your action as your app under the surface's claim; asking faster than half of `refreshSec` returns the last answer.

Placements: `sidebar-footer` is drawn today; `topbar` is accepted and will be drawn by the top-bar strip.

## A page in Settings

A `settings-page` surface names a view. Mini draws that view inside the Settings layout, in a frame with a token claimed for the surface; the view is told its slot is `settings-page`, so it can drop its own header and any sidebar rows. Without `section`, the page gets an entry under "Apps" in the Settings navigation. With `section: "diagnostics"`, it takes the place of the built-in doorway in Settings › Advanced › Diagnostics (the logs and the verbose-logs switch stay below your page).

## What a surface may use

A surface token reaches `cap/*`, `actions/invoke`, `events` and a read of your own settings, nothing else. A capability call is allowed only when the surface lists it:

| Refusal (`forbidden`, `detail.reason`) | Meaning |
| --- | --- |
| `surface_not_declared` | The surface does not list that capability. |
| `surface_field_not_declared` | A `system.read` field the surface did not list. |
| `surface_manage_not_declared` | `host.metrics` `reveal` or `clearCache` without `host.metrics:manage`. |

The claim travels with the work: the worker calls made by an action invoked with a surface token, and by the status action itself, are narrowed the same way. (A background run that reads from another app is the one exception: see [Background work](background.md).) Your app's own token is never narrowed. Handle the refusals like any `forbidden`.

In the Settings page above, that means a button that clears caches works (the surface lists `host.metrics:manage`), while a stray `shell.sidebar` call from the same view is refused. Check `mini.view.slot === "settings-page"` and skip what the page does not need.

## The person's picker

In the Library, each app's page has "Where it appears": one switch per surface, and a placement choice for a status line. The context menu of the app's sidebar button has the same switches. Turning a surface off:

* removes it from the screen at once and stops the timer that looks at it;
* drops its cached answer and refuses a call with its old token (`conflict`, `detail.reason: "surface_off"`).

Listen for the host event `surfaces.changed {appId, surface, on}` if your view wants to follow.

## Testing

* The manifest rules have shared cases (`sdk/js/contract/surfaces.cases.json`) that Rust and TypeScript both run. In your own tests, `validateSurfaces` and `surfaceAllows` from `@mini/types` give the same answers as the host (see `apps/sysmon/test/manifest.test.ts`).
* Test the status action as a pure function from your data to the line, including the longest one.
* `mini app check` and `mini app schema` know the block.

## System Monitor as the example

`apps/sysmon` has a `status` surface (Mini's processor and memory, in the sidebar footer) and a `settings-page` surface for its Diagnostics page. Both use `host.metrics`, so the app can keep saying it measures only Mini. An app that needs the whole computer (a load meter, the busiest programs) uses [`system.read`](capabilities.md) with the fields it needs, and lists only those fields in each surface.
