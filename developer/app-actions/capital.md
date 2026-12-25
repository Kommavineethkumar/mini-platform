# Capital: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Plan and review your hours privately. Its id is `dev.mini.capital`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List planned and finished hours](#list-planned-and-finished-hours) | Lists hours with their ids, latest first: for one day, or for all days. | Reads |
| [List backlog items](#list-backlog-items) | Lists every backlog item with its id, both open and completed. | Reads |
| [List tasks saved for the Agent](#list-tasks-saved-for-the-agent) | Lists the tasks in Capital's Agent queue with their ids and where each one stands. | Reads |
| [Sum up a week of finished hours](#sum-up-a-week-of-finished-hours) | Sums up the finished hours of seven days: how many, on what, how much they were worth and when. | Reads |
| [Export a backup](#export-a-backup) | Answers all of the person's Capital hours, backlog items and saved Agent tasks as one backup. | Reads |
| [Read the last backup import](#read-the-last-backup-import) | What the last imported backup added and when, or null when there is none to take back. | Reads |
| [Plan an hour](#plan-an-hour) | Puts one hour on the person's plan: what it is for, on which day and from what time. | Changes |
| [Change a planned hour](#change-a-planned-hour) | Renames a planned hour, moves it to another day or time, or changes its category, who does it or what should come of it. | Changes |
| [Close an hour](#close-an-hour) | Ends an hour with a record of what happened, how much it was worth and how focused it was. | Changes |
| [Tick an hour off](#tick-an-hour-off) | Marks a planned hour as done, as it was planned, with no ratings or notes. | Changes |
| [Take back a ticked-off hour](#take-back-a-ticked-off-hour) | Puts an hour that was ticked off back on the plan. | Changes |
| [Add a backlog item](#add-a-backlog-item) | Adds one backlog item: something to do one day, with no day or time yet. | Changes |
| [Complete a backlog item](#complete-a-backlog-item) | Marks one backlog item as done, so it leaves the open backlog. | Changes |
| [Save a task to hand to the Agent later (does not start it)](#save-a-task-to-hand-to-the-agent-later-does-not-start-it) | Saves a task with its instructions in Capital's Agent queue. | Changes |
| [Change where a saved Agent task stands](#change-where-a-saved-agent-task-stands) | Sets where one task in Capital's Agent queue stands, with a line about it. | Changes |
| [Import a backup](#import-a-backup) | Adds the records of a Capital backup and skips those that are already there. | Changes |
| [Take back an imported backup](#take-back-an-imported-backup) | Remove the records that the last imported backup added. | Changes |
| [Delete one planned hour](#delete-one-planned-hour) | Takes one hour off the person's plan for good; its undo puts it back. | Changes |
| [Put an hour back](#put-an-hour-back) | Put back an hour as an earlier change or delete left it. | Changes |
| [Delete a backlog item](#delete-a-backlog-item) | Deletes one backlog item; its undo puts it back. | Changes |
| [Put a backlog item back](#put-a-backlog-item-back) | Put back a backlog item as an earlier change or delete left it. | Changes |
| [Change a backlog item](#change-a-backlog-item) | Changes one backlog item: its words, category, energy or length, or whether it is open. | Changes |
| [Share to Board](#share-to-board) | Create a Board task using only the explicitly supplied title, notes and assignee. | Changes |

## List planned and finished hours

`capital.hour.list.v1`

Lists hours with their ids, latest first: for one day, or for all days. Use this to see the plan, or to find the id that the other hour actions ask for.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.hour.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `date` | string | Only this day, as YYYY-MM-DD. Leave out for all days. |
| `limit` | integer | The most hours to list, 200 when left out. 1 to 5000. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `hours` | list of objects |  |
| `hours[].id` | string |  |
| `hours[].date` | string | YYYY-MM-DD. |
| `hours[].startTime` | string | HH:MM. |
| `hours[].intention` | string | What the hour is for. |
| `hours[].category` | string |  |
| `hours[].workMode` | string |  |
| `hours[].expectedOutput` | string |  |
| `hours[].status` | string | planned or completed. |
| `hours[].actualActivity` | string | Once it is done: what was done. |
| `hours[].output` | string |  |
| `hours[].score` | integer | 1 to 5. |
| `hours[].focus` | integer | 1 to 5. |
| `hours[].energy` | string |  |
| `hours[].interruptions` | integer |  |
| `hours[].notes` | string |  |
| `hours[].followUp` | string |  |
| `hours[].tickedOff` | boolean | Done with one tick, with no ratings. |
| `hours[].createdAt` | string |  |
| `hours[].updatedAt` | string |  |

## List backlog items

`capital.backlog.list.v1`

Lists every backlog item with its id, both open and completed. Use this to see what waits for later, or to find the id that the other backlog actions ask for.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.backlog.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `backlog` | list of objects |  |
| `backlog[].id` | string |  |
| `backlog[].title` | string |  |
| `backlog[].category` | string |  |
| `backlog[].energy` | string |  |
| `backlog[].minutes` | integer |  |
| `backlog[].expectedOutput` | string |  |
| `backlog[].status` | string | open or completed. |
| `backlog[].createdAt` | string |  |
| `backlog[].updatedAt` | string |  |

## List tasks saved for the Agent

`capital.task.list.v1`

Lists the tasks in Capital's Agent queue with their ids and where each one stands. Use this to see what is saved for the Agent, or to find an id.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.task.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `tasks` | list of objects |  |
| `tasks[].id` | string |  |
| `tasks[].title` | string |  |
| `tasks[].instructions` | string |  |
| `tasks[].status` | string |  |
| `tasks[].statusMessage` | string |  |
| `tasks[].createdAt` | string |  |
| `tasks[].updatedAt` | string |  |

## Sum up a week of finished hours

`capital.analytics.weekly.v1`

Sums up the finished hours of seven days: how many, on what, how much they were worth and when. Use this when the person asks how their week went.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.analytics.weekly.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `date` | string | The last of the seven days, as YYYY-MM-DD. Today when left out. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `count` | integer | Finished hours in the seven days. |
| `categoryCounts` | object |  |
| `categoryCounts.Learning` | integer |  |
| `categoryCounts.Artifact Creation` | integer |  |
| `categoryCounts.Opportunity Development` | integer |  |
| `categoryCounts.Automation & Leverage` | integer |  |
| `categoryCounts.Work & Domain Depth` | integer |  |
| `categoryCounts.Reflection & Optimization` | integer |  |
| `averageValue` | number or null | 1 to 5, or null when none was rated. |
| `outputCount` | integer | Hours that came to something written down. |
| `interruptions` | integer |  |
| `modes` | object |  |
| `modes.human` | integer |  |
| `modes.agent` | integer |  |
| `modes.oversight` | integer |  |
| `timeBands` | object |  |
| `timeBands.morning` | integer |  |
| `timeBands.afternoon` | integer |  |
| `timeBands.evening` | integer |  |
| `days` | list of objects |  |
| `days[].date` | string | YYYY-MM-DD. |
| `days[].hours` | integer |  |
| `days[].leverage` | number |  |
| `recommendation` | string |  |

## Export a backup

`capital.backup.export.v1`

Answers all of the person's Capital hours, backlog items and saved Agent tasks as one backup. Use this only when they ask for a backup; to look things up, use the list actions.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("capital.backup.export.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `version` | integer |  |
| `exportedAt` | string |  |
| `hours` | list of objects |  |
| `backlog` | list of objects |  |
| `tasks` | list of objects |  |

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
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object or null |  |

## Plan an hour

`capital.hour.plan.v1`

Puts one hour on the person's plan: what it is for, on which day and from what time. Use this when they want to plan an hour. To change one that is planned, use capital.hour.update.v1; to keep something with no time yet, use capital.backlog.add.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.plan.v1", { intention: "…", category: "Learning", workMode: "human", date: "2026-12-28", startTime: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `intention` (needed) | string | What the person means to do in that hour. |
| `category` (needed) | "Learning", "Artifact Creation", "Opportunity Development", "Automation & Leverage", "Work & Domain Depth", "Reflection & Optimization" | What the time is for. The person sees Artifact Creation as "Making things", Opportunity Development as "Finding new work", Automation & Leverage as "Saving time later", Work & Domain Depth as "Main work" and Reflection & Optimization as "Thinking and improving". |
| `workMode` (needed) | "human", "agent", "oversight" | Who does the work: human (the person), agent (an agent does it) or oversight (the person looks after an agent's work). |
| `expectedOutput` | string | What should exist when the hour is over, if they said. |
| `date` (needed) | string | The person's own calendar date, as YYYY-MM-DD. |
| `startTime` (needed) | string | When the hour starts, as HH:MM on a 24-hour clock in the person's own time. |
| `once` | boolean | Leave it out when the same intention is planned within that hour already. A widget sends it, so a second press on its card plans nothing. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `hour` | object | The hour as it is now. |
| `hour.id` | string |  |
| `hour.date` | string | YYYY-MM-DD. |
| `hour.startTime` | string | HH:MM. |
| `hour.intention` | string | What the hour is for. |
| `hour.category` | string |  |
| `hour.workMode` | string |  |
| `hour.expectedOutput` | string |  |
| `hour.status` | string | planned or completed. |
| `hour.actualActivity` | string | Once it is done: what was done. |
| `hour.output` | string |  |
| `hour.score` | integer | 1 to 5. |
| `hour.focus` | integer | 1 to 5. |
| `hour.energy` | string |  |
| `hour.interruptions` | integer |  |
| `hour.notes` | string |  |
| `hour.followUp` | string |  |
| `hour.tickedOff` | boolean | Done with one tick, with no ratings. |
| `hour.createdAt` | string |  |
| `hour.updatedAt` | string |  |
| `already` | boolean | It was there already, so nothing was added. |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

## Change a planned hour

`capital.hour.update.v1`

Renames a planned hour, moves it to another day or time, or changes its category, who does it or what should come of it. What you leave out stays as it is. Use this when the person wants a planned hour to be different. Refused once the hour is done.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The hour's id, from capital.hour.list.v1. |
| `intention` | string | The new words for what the hour is for. |
| `category` | "Learning", "Artifact Creation", "Opportunity Development", "Automation & Leverage", "Work & Domain Depth", "Reflection & Optimization" | What the time is for. The person sees Artifact Creation as "Making things", Opportunity Development as "Finding new work", Automation & Leverage as "Saving time later", Work & Domain Depth as "Main work" and Reflection & Optimization as "Thinking and improving". |
| `workMode` | "human", "agent", "oversight" | Who does the work: human (the person), agent (an agent does it) or oversight (the person looks after an agent's work). |
| `date` | string | The day to move it to, as YYYY-MM-DD. |
| `startTime` | string | The new start, as HH:MM on a 24-hour clock in the person's own time. |
| `expectedOutput` | string | What should exist when the hour is over. Empty text clears it. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `hour` | object | The hour as it is now. |
| `hour.id` | string |  |
| `hour.date` | string | YYYY-MM-DD. |
| `hour.startTime` | string | HH:MM. |
| `hour.intention` | string | What the hour is for. |
| `hour.category` | string |  |
| `hour.workMode` | string |  |
| `hour.expectedOutput` | string |  |
| `hour.status` | string | planned or completed. |
| `hour.actualActivity` | string | Once it is done: what was done. |
| `hour.output` | string |  |
| `hour.score` | integer | 1 to 5. |
| `hour.focus` | integer | 1 to 5. |
| `hour.energy` | string |  |
| `hour.interruptions` | integer |  |
| `hour.notes` | string |  |
| `hour.followUp` | string |  |
| `hour.tickedOff` | boolean | Done with one tick, with no ratings. |
| `hour.createdAt` | string |  |
| `hour.updatedAt` | string |  |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

## Close an hour

`capital.hour.close.v1`

Ends an hour with a record of what happened, how much it was worth and how focused it was. Use this when the person gives those answers. To only tick it off, use capital.hour.done.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.close.v1", { id: "<its id>", actualActivity: "…", score: 1, focus: 1, energy: "Low", interruptions: 1 });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The hour's id, from capital.hour.list.v1. |
| `actualActivity` (needed) | string | What the person did in that hour. |
| `output` | string | What came out of it, such as a draft or a decision. |
| `score` (needed) | integer | How much the hour was worth, from 1 (little) to 5 (a lot). The person's own rating: ask, never guess. 1 to 5. |
| `focus` (needed) | integer | How focused they were, from 1 (not at all) to 5 (fully). The person's own rating: ask, never guess. 1 to 5. |
| `energy` (needed) | "Low", "Medium", "High" | How much energy they had. |
| `interruptions` (needed) | integer | How many times they were interrupted, 0 or more. At least 0. |
| `notes` | string | Anything else to remember about the hour. |
| `followUp` | string | What to do next, if anything. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `hour` | object | The hour as it is now. |
| `hour.id` | string |  |
| `hour.date` | string | YYYY-MM-DD. |
| `hour.startTime` | string | HH:MM. |
| `hour.intention` | string | What the hour is for. |
| `hour.category` | string |  |
| `hour.workMode` | string |  |
| `hour.expectedOutput` | string |  |
| `hour.status` | string | planned or completed. |
| `hour.actualActivity` | string | Once it is done: what was done. |
| `hour.output` | string |  |
| `hour.score` | integer | 1 to 5. |
| `hour.focus` | integer | 1 to 5. |
| `hour.energy` | string |  |
| `hour.interruptions` | integer |  |
| `hour.notes` | string |  |
| `hour.followUp` | string |  |
| `hour.tickedOff` | boolean | Done with one tick, with no ratings. |
| `hour.createdAt` | string |  |
| `hour.updatedAt` | string |  |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

## Tick an hour off

`capital.hour.done.v1`

Marks a planned hour as done, as it was planned, with no ratings or notes. Use this when the person says an hour is done. To record how it went, use capital.hour.close.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.done.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The hour's id, from capital.hour.list.v1. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `hour` | object | The hour as it is now. |
| `hour.id` | string |  |
| `hour.date` | string | YYYY-MM-DD. |
| `hour.startTime` | string | HH:MM. |
| `hour.intention` | string | What the hour is for. |
| `hour.category` | string |  |
| `hour.workMode` | string |  |
| `hour.expectedOutput` | string |  |
| `hour.status` | string | planned or completed. |
| `hour.actualActivity` | string | Once it is done: what was done. |
| `hour.output` | string |  |
| `hour.score` | integer | 1 to 5. |
| `hour.focus` | integer | 1 to 5. |
| `hour.energy` | string |  |
| `hour.interruptions` | integer |  |
| `hour.notes` | string |  |
| `hour.followUp` | string |  |
| `hour.tickedOff` | boolean | Done with one tick, with no ratings. |
| `hour.createdAt` | string |  |
| `hour.updatedAt` | string |  |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

## Take back a ticked-off hour

`capital.hour.reopen.v1`

Puts an hour that was ticked off back on the plan. Use this when it was ticked off by mistake. Refused for an hour closed with ratings or notes.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.reopen.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The hour's id, from capital.hour.list.v1. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `hour` | object | The hour as it is now. |
| `hour.id` | string |  |
| `hour.date` | string | YYYY-MM-DD. |
| `hour.startTime` | string | HH:MM. |
| `hour.intention` | string | What the hour is for. |
| `hour.category` | string |  |
| `hour.workMode` | string |  |
| `hour.expectedOutput` | string |  |
| `hour.status` | string | planned or completed. |
| `hour.actualActivity` | string | Once it is done: what was done. |
| `hour.output` | string |  |
| `hour.score` | integer | 1 to 5. |
| `hour.focus` | integer | 1 to 5. |
| `hour.energy` | string |  |
| `hour.interruptions` | integer |  |
| `hour.notes` | string |  |
| `hour.followUp` | string |  |
| `hour.tickedOff` | boolean | Done with one tick, with no ratings. |
| `hour.createdAt` | string |  |
| `hour.updatedAt` | string |  |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

## Add a backlog item

`capital.backlog.add.v1`

Adds one backlog item: something to do one day, with no day or time yet. Use this when the person wants to keep an idea or a job for later. For a set day and time, use capital.hour.plan.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backlog.add.v1", { title: "Call the plumber", category: "Learning", energy: "Low", minutes: 1 });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string | What there is to do. |
| `category` (needed) | "Learning", "Artifact Creation", "Opportunity Development", "Automation & Leverage", "Work & Domain Depth", "Reflection & Optimization" | What the time is for. The person sees Artifact Creation as "Making things", Opportunity Development as "Finding new work", Automation & Leverage as "Saving time later", Work & Domain Depth as "Main work" and Reflection & Optimization as "Thinking and improving". |
| `energy` (needed) | "Low", "Medium", "High" | How much energy it takes. |
| `minutes` (needed) | integer | About how long it takes, in minutes. At least 1. |
| `expectedOutput` | string | What should exist when it is done, if they said. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `item` | object | The item as it is now. |
| `item.id` | string |  |
| `item.title` | string |  |
| `item.category` | string |  |
| `item.energy` | string |  |
| `item.minutes` | integer |  |
| `item.expectedOutput` | string |  |
| `item.status` | string | open or completed. |
| `item.createdAt` | string |  |
| `item.updatedAt` | string |  |
| `already` | boolean | It was there already, so nothing was added. |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

## Complete a backlog item

`capital.backlog.complete.v1`

Marks one backlog item as done, so it leaves the open backlog. Use this when the person has done it. To remove it without doing it, use capital.backlog.delete.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backlog.complete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The backlog item's id, from capital.backlog.list.v1. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `item` | object | The item as it is now. |
| `item.id` | string |  |
| `item.title` | string |  |
| `item.category` | string |  |
| `item.energy` | string |  |
| `item.minutes` | integer |  |
| `item.expectedOutput` | string |  |
| `item.status` | string | open or completed. |
| `item.createdAt` | string |  |
| `item.updatedAt` | string |  |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

## Save a task to hand to the Agent later (does not start it)

`capital.task.queue.v1`

Saves a task with its instructions in Capital's Agent queue. Nothing starts: the person hands it over themselves. Use this when they want to keep work for the Agent. For something they will do themselves, use capital.backlog.add.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.task.queue.v1", { title: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string | What the task is, in a few words. |
| `instructions` | string | What the Agent should do, in full. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `task` | object | The task as it is now. |
| `task.id` | string |  |
| `task.title` | string |  |
| `task.instructions` | string |  |
| `task.status` | string |  |
| `task.statusMessage` | string |  |
| `task.createdAt` | string |  |
| `task.updatedAt` | string |  |

## Change where a saved Agent task stands

`capital.task.update.v1`

Sets where one task in Capital's Agent queue stands, with a line about it. It only changes the record: it does not start, stop or tell the Agent. Use this when the person says a saved task is done or no longer needed.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.task.update.v1", { id: "<its id>", status: "inbox" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The task's id, from capital.task.list.v1. |
| `status` (needed) | "inbox", "queued", "running", "completed", "cancelled", "needs_input" | Where the task stands now. |
| `statusMessage` | string | A line about it, such as what came out or what is missing. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `task` | object | The task as it is now. |
| `task.id` | string |  |
| `task.title` | string |  |
| `task.instructions` | string |  |
| `task.status` | string |  |
| `task.statusMessage` | string |  |
| `task.createdAt` | string |  |
| `task.updatedAt` | string |  |

## Import a backup

`capital.backup.import.v1`

Adds the records of a Capital backup and skips those that are already there. Use this when the person gives a backup to bring in.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backup.import.v1", { backup: {} });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `backup` (needed) | object | The whole backup, as capital.backup.export.v1 answers it. |
| `batch` | string | The same id on each part of one import. With it, the whole import can be taken back. |
| `name` | string | The name of the file, shown beside the way to take the import back. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `imported` | object | How many were added. |
| `imported.hours` | integer |  |
| `imported.backlog` | integer |  |
| `imported.tasks` | integer |  |
| `skipped` | object | How many were there already. |
| `skipped.hours` | integer |  |
| `skipped.backlog` | integer |  |
| `skipped.tasks` | integer |  |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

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
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `restored` | boolean |  |
| `removed` | integer |  |
| `kept` | integer | Changed since, so they stay. |
| `message` | string |  |

## Delete one planned hour

`capital.hour.delete.v1`

Takes one hour off the person's plan for good; its undo puts it back. Use this when they no longer want it. To move or rename it, use capital.hour.update.v1; when it is done, use capital.hour.done.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.hour.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The hour's id, from capital.hour.list.v1. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `expectedUpdatedAt` | string | The updatedAt the record had when this was read; the change is refused if it changed since. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deleted` | boolean | False when it was gone already. |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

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
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `hour` | object | The hour as it is now. |
| `hour.id` | string |  |
| `hour.date` | string | YYYY-MM-DD. |
| `hour.startTime` | string | HH:MM. |
| `hour.intention` | string | What the hour is for. |
| `hour.category` | string |  |
| `hour.workMode` | string |  |
| `hour.expectedOutput` | string |  |
| `hour.status` | string | planned or completed. |
| `hour.actualActivity` | string | Once it is done: what was done. |
| `hour.output` | string |  |
| `hour.score` | integer | 1 to 5. |
| `hour.focus` | integer | 1 to 5. |
| `hour.energy` | string |  |
| `hour.interruptions` | integer |  |
| `hour.notes` | string |  |
| `hour.followUp` | string |  |
| `hour.tickedOff` | boolean | Done with one tick, with no ratings. |
| `hour.createdAt` | string |  |
| `hour.updatedAt` | string |  |
| `restored` | boolean | False when it was there already. |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

## Delete a backlog item

`capital.backlog.delete.v1`

Deletes one backlog item; its undo puts it back. Use this when the person no longer wants it. When it is done, use capital.backlog.complete.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backlog.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The backlog item's id, from capital.backlog.list.v1. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `expectedUpdatedAt` | string | The updatedAt the record had when this was read; the change is refused if it changed since. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deleted` | boolean | False when it was gone already. |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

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
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `item` | object | The item as it is now. |
| `item.id` | string |  |
| `item.title` | string |  |
| `item.category` | string |  |
| `item.energy` | string |  |
| `item.minutes` | integer |  |
| `item.expectedOutput` | string |  |
| `item.status` | string | open or completed. |
| `item.createdAt` | string |  |
| `item.updatedAt` | string |  |
| `restored` | boolean | False when it was there already. |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

## Change a backlog item

`capital.backlog.update.v1`

Changes one backlog item: its words, category, energy or length, or whether it is open. What you leave out stays as it is. Use this when the person corrects an item.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("capital.backlog.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The backlog item's id, from capital.backlog.list.v1. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `title` | string | The new words for what there is to do. |
| `category` | "Learning", "Artifact Creation", "Opportunity Development", "Automation & Leverage", "Work & Domain Depth", "Reflection & Optimization" | What the time is for. The person sees Artifact Creation as "Making things", Opportunity Development as "Finding new work", Automation & Leverage as "Saving time later", Work & Domain Depth as "Main work" and Reflection & Optimization as "Thinking and improving". |
| `energy` | "Low", "Medium", "High" | How much energy it takes. |
| `minutes` | integer | About how long it takes, in minutes. At least 1. |
| `expectedOutput` | string | What should exist when it is done. |
| `status` | "open", "completed" | open puts it back on the backlog; completed marks it done. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `item` | object | The item as it is now. |
| `item.id` | string |  |
| `item.title` | string |  |
| `item.category` | string |  |
| `item.energy` | string |  |
| `item.minutes` | integer |  |
| `item.expectedOutput` | string |  |
| `item.status` | string | open or completed. |
| `item.createdAt` | string |  |
| `item.updatedAt` | string |  |
| `undo` | object or null | How to take this back. Null or left out when nothing changed. |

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
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.
