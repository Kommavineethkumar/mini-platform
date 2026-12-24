# Capital: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Plan and review your hours privately. Its id is `dev.mini.capital`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List hours](#list-hours) | List recorded hours, optionally filtered by date. | Reads |
| [List backlog items](#list-backlog-items) | List the items on the backlog. | Reads |
| [List agent tasks](#list-agent-tasks) | List tasks and their current statuses. | Reads |
| [Review weekly patterns](#review-weekly-patterns) | Summarize closed hours over seven calendar days. | Reads |
| [Export a backup](#export-a-backup) | Export Capital records and preserved backup metadata. | Reads |
| [Read the last backup import](#read-the-last-backup-import) | What the last imported backup added and when, or null when there is none to take back. | Reads |
| [Plan an hour](#plan-an-hour) | Save an intention, category, work mode, date, and start time for an hour. | Changes |
| [Close an hour](#close-an-hour) | Record what happened during a planned hour and any follow-up. | Changes |
| [Tick an hour off](#tick-an-hour-off) | Mark a planned hour as done as planned, without ratings or notes. | Changes |
| [Take back a ticked-off hour](#take-back-a-ticked-off-hour) | Put an hour that was ticked off back on the plan. | Changes |
| [Add a backlog item](#add-a-backlog-item) | Save something to do later on the backlog, with its category, energy, and estimated time. | Changes |
| [Complete a backlog item](#complete-a-backlog-item) | Mark a backlog item as completed. | Changes |
| [Create an agent task](#create-an-agent-task) | Save a task and its instructions in the agent queue. | Changes |
| [Update an agent task](#update-an-agent-task) | Change a task status and optionally record a completion summary. | Changes |
| [Import a backup](#import-a-backup) | Import backup records while skipping IDs already present. | Changes |
| [Take back an imported backup](#take-back-an-imported-backup) | Remove the records that the last imported backup added. | Changes |
| [Delete an hour](#delete-an-hour) | Delete the selected record. | Changes |
| [Put an hour back](#put-an-hour-back) | Put back an hour as an earlier change or delete left it. | Changes |
| [Delete a backlog item](#delete-a-backlog-item) | Delete the selected record. | Changes |
| [Put a backlog item back](#put-a-backlog-item-back) | Put back a backlog item as an earlier change or delete left it. | Changes |
| [Update a backlog item](#update-a-backlog-item) | Update selected fields on a backlog item. | Changes |
| [Share to Board](#share-to-board) | Create a Board task using only the explicitly supplied title, notes and assignee. | Changes |

## List hours

`capital.hour.list.v1`

List recorded hours, optionally filtered by date.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.hour.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `date` | string | The local calendar date in YYYY-MM-DD format. |
| `limit` | integer | The limit for this action. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## List backlog items

`capital.backlog.list.v1`

List the items on the backlog.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.backlog.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## List agent tasks

`capital.task.list.v1`

List tasks and their current statuses.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.task.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Review weekly patterns

`capital.analytics.weekly.v1`

Summarize closed hours over seven calendar days.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.analytics.weekly.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `date` | string | The local calendar date in YYYY-MM-DD format. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Export a backup

`capital.backup.export.v1`

Export Capital records and preserved backup metadata.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.backup.export.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Read the last backup import

`capital.backup.last.v1`

What the last imported backup added and when, or null when there is none to take back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.backup.last.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Plan an hour

`capital.hour.plan.v1`

Save an intention, category, work mode, date, and start time for an hour.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.plan.v1", { intention: "…", category: "…", workMode: "…", date: "2026-12-28", startTime: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `intention` (needed) | string | The intention for this action. |
| `category` (needed) | string | What the time is for, exactly one of: Learning, Artifact Creation (shown to the person as Making things), Opportunity Development (Finding new work), Automation & Leverage (Saving time later), Work & Domain Depth (Main work), Reflection & Optimization (Thinking and improving). |
| `workMode` (needed) | string | The workMode for this action. |
| `expectedOutput` | string | The expectedOutput for this action. |
| `date` (needed) | string | The local calendar date in YYYY-MM-DD format. |
| `startTime` (needed) | string | The local start time in HH:MM format. |
| `once` | boolean | Leave it out when the same intention is planned within that hour already. A widget sends it, so a second press on its card plans nothing. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Close an hour

`capital.hour.close.v1`

Record what happened during a planned hour and any follow-up.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.close.v1", { id: "<its id>", actualActivity: "…", score: 1, focus: 1, energy: "…", interruptions: 1 });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The ID of the record. |
| `actualActivity` (needed) | string | The actualActivity for this action. |
| `output` | string | The output for this action. |
| `score` (needed) | integer | The score for this action. |
| `focus` (needed) | integer | The focus for this action. |
| `energy` (needed) | string | The energy for this action. |
| `interruptions` (needed) | integer | The interruptions for this action. |
| `notes` | string | The notes for this action. |
| `followUp` | string | The followUp for this action. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Tick an hour off

`capital.hour.done.v1`

Mark a planned hour as done as planned, without ratings or notes. Use capital.hour.close.v1 to record those.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.done.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The ID of the record. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Take back a ticked-off hour

`capital.hour.reopen.v1`

Put an hour that was ticked off back on the plan. Refused for an hour closed out with ratings or notes.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.reopen.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The ID of the record. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Add a backlog item

`capital.backlog.add.v1`

Save something to do later on the backlog, with its category, energy, and estimated time.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backlog.add.v1", { title: "Call the plumber", category: "…", energy: "…", minutes: 1 });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string | The title for this action. |
| `category` (needed) | string | What the time is for, exactly one of: Learning, Artifact Creation (shown to the person as Making things), Opportunity Development (Finding new work), Automation & Leverage (Saving time later), Work & Domain Depth (Main work), Reflection & Optimization (Thinking and improving). |
| `energy` (needed) | string | The energy for this action. |
| `minutes` (needed) | integer | The minutes for this action. |
| `expectedOutput` | string | The expectedOutput for this action. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Complete a backlog item

`capital.backlog.complete.v1`

Mark a backlog item as completed.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backlog.complete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The ID of the record. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Create an agent task

`capital.task.queue.v1`

Save a task and its instructions in the agent queue.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.task.queue.v1", { title: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string | The title for this action. |
| `instructions` | string | The instructions for this action. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Update an agent task

`capital.task.update.v1`

Change a task status and optionally record a completion summary.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.task.update.v1", { id: "<its id>", status: "inbox" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The ID of the record. |
| `status` (needed) | "inbox", "queued", "running", "completed", "cancelled", "needs_input" | The new status. |
| `statusMessage` | string | A summary or additional status details. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Import a backup

`capital.backup.import.v1`

Import backup records while skipping IDs already present.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backup.import.v1", { backup: {} });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `backup` (needed) | object | The backup for this action. |
| `batch` | string | The same id on each part of one import. With it, the whole import can be taken back. |
| `name` | string | The name of the file, shown beside the way to take the import back. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Take back an imported backup

`capital.backup.undo.v1`

Remove the records that the last imported backup added. Records changed since stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backup.undo.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The import, from capital.backup.last.v1. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Delete an hour

`capital.hour.delete.v1`

Delete the selected record.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The ID of the record. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |
| `expectedUpdatedAt` | string | The updatedAt the record had when this was read; the change is refused if it changed since. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Put an hour back

`capital.hour.restore.v1`

Put back an hour as an earlier change or delete left it. Refused when the hour changed since.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.restore.v1", { hour: {} });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `hour` (needed) | object | The hour as it was, with its id, from an earlier answer's way back. |
| `expectedUpdatedAt` | string | When given, the record must still have this updatedAt and is put back as given; when left out, nothing may have its place yet. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Delete a backlog item

`capital.backlog.delete.v1`

Delete the selected record.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backlog.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The ID of the record. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |
| `expectedUpdatedAt` | string | The updatedAt the record had when this was read; the change is refused if it changed since. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Put a backlog item back

`capital.backlog.restore.v1`

Put back a backlog item as an earlier change or delete left it. Refused when it changed since.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backlog.restore.v1", { item: {} });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `item` (needed) | object | The backlog item as it was, with its id, from an earlier answer's way back. |
| `expectedUpdatedAt` | string | When given, the record must still have this updatedAt and is put back as given; when left out, nothing may have its place yet. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Update a backlog item

`capital.backlog.update.v1`

Update selected fields on a backlog item.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backlog.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The ID of the record. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |
| `title` | string | The updated title. |
| `category` | string | The updated category. What the time is for, exactly one of: Learning, Artifact Creation (shown to the person as Making things), Opportunity Development (Finding new work), Automation & Leverage (Saving time later), Work & Domain Depth (Main work), Reflection & Optimization (Thinking and improving). |
| `energy` | string | The updated energy. |
| `minutes` | integer | The updated minutes. |
| `expectedOutput` | string | The updated expectedOutput. |
| `status` | string | The updated status. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Share to Board

`capital.promote.teamboard.v1`

Create a Board task using only the explicitly supplied title, notes and assignee.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.promote.teamboard.v1", { title: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string | The user-approved task title. |
| `notes` | string | The user-approved text to share. |
| `assignee` | string | The optional assignee. |
| `expectedWorkspace` | string | The workspace that must still be active when saving. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.
