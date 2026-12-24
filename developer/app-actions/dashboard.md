# Dashboard: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Your start page: ask the agent, see what needs you, and add widgets from your apps or build your own. In a team workspace, see what everyone is on today, keep a list of links together, count down to shared dates, move a few goals on together or let one count itself from tasks on Board, put up a notice for everyone and ask a quick question with answers to choose from. Its id is `dev.mini.dashboard`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Add a tile to the Dashboard](#add-a-tile-to-the-dashboard) | Puts an app's widget, or a pinned action, on the Dashboard. | Changes |
| [Take back added Dashboard tiles](#take-back-added-dashboard-tiles) | Removes tiles that "Add a tile to the Dashboard" put there, by the ids it answered. | Changes |
| [Apply a shared Dashboard layout](#apply-a-shared-dashboard-layout) | Replaces the Dashboard's widgets with a shared layout's: which widgets, in what order, at what size. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.url` (Pin to Dashboard) and `share.text` (Pin to Dashboard).

## Add a tile to the Dashboard

`dashboard.tile.add.v1`

Puts an app's widget, or a pinned action, on the Dashboard. Use kind "widget" with the app and widget ids, or kind "action" with the app and action ids; a pinned action runs when pressed, as whoever presses it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("dashboard.tile.add.v1", { kind: "widget", app: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `kind` (needed) | "widget", "action" |  |
| `app` (needed) | string | Id of the app. |
| `widget` | string | Widget id (kind widget) |
| `action` | string | Action id (kind action) |
| `label` | string | Button text for a pinned action. |
| `input` | object | Input the pinned action is run with. |
| `size` | "s", "m", "l", "xl" |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `queued` | boolean |  |
| `id` | string |  |

## Take back added Dashboard tiles

`dashboard.tile.remove.v1`

Removes tiles that "Add a tile to the Dashboard" put there, by the ids it answered. Tiles the person added on the Dashboard itself are never removed. The person can put them back with Undo on the Dashboard.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("dashboard.tile.remove.v1", { ids: [ "…" ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `ids` (needed) | list of strings | The ids that adding the tiles answered. At most 20. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `queued` | boolean |  |

## Apply a shared Dashboard layout

`dashboard.layout.apply.v1`

Replaces the Dashboard's widgets with a shared layout's: which widgets, in what order, at what size. The person chooses this in Mini's layout picker; it shows the next time the Dashboard is open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("dashboard.layout.apply.v1", { items: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |
| `items` (needed) | list | At most 40. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `queued` | boolean |  |
