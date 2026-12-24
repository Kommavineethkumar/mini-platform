# Focus: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

A calm focus timer. Private, unless you let your team see when you are focusing, plan a time together, say what you want to finish in a shared block, leave someone a note or choose who may reach you while you focus. Its id is `dev.mini.focus`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Sum up your focus totals](#sum-up-your-focus-totals) | Adds up the finished focus blocks of the last days: blocks and minutes in all, for each day and category, and the streak. | Reads |
| [List finished blocks](#list-finished-blocks) | Lists finished focus blocks one by one, newest first, with the name, category, links and the minutes planned and focused. | Reads |
| [Read the time focused on a task](#read-the-time-focused-on-a-task) | For Mini itself: tells Board how many minutes of finished focus blocks were for one task, and when the last one ended. | Reads |
| [List your block lengths](#list-your-block-lengths) | Lists the lengths offered when a focus block begins, each with a name. | Reads |
| [Start a focus block](#start-a-focus-block) | Starts a focus block with a name and a length in minutes, 25 when none is given. | Changes |
| [Check on your focus block](#check-on-your-focus-block) | Says whether a focus block runs or is paused, what it is about, how much time is left and how many were finished today. | Changes |
| [Pause your focus block](#pause-your-focus-block) | Pauses the running focus block and keeps the time that is left. | Changes |
| [Resume your focus block](#resume-your-focus-block) | Goes on with the paused focus block, with the time that was left. | Changes |
| [Finish your focus block now](#finish-your-focus-block-now) | Ends the running or paused focus block now and counts the minutes focused so far. | Changes |
| [Cancel your focus block](#cancel-your-focus-block) | Stops the running or paused focus block and counts nothing. | Changes |
| [Bring back a cancelled block](#bring-back-a-cancelled-block) | Brings back the focus block you just cancelled, as it was: within 10 minutes of the cancel, only if no other block has started since, and a running block only while its time has not run out. | Changes |
| [Add time to a focus block, or end it sooner](#add-time-to-a-focus-block-or-end-it-sooner) | Gives the running or paused focus block more minutes: 5 when no number is given. | Changes |
| [Rename your focus block](#rename-your-focus-block) | Changes what the running or paused focus block is about. | Changes |
| [End a focus block whose time is up](#end-a-focus-block-whose-time-is-up) | For Mini itself: the timer that ends a focus block whose time is up, or says that a break is over. | Changes |
| [Keep my times to focus together](#keep-my-times-to-focus-together) | For Mini itself: Focus hands over the times to focus together that the person said they are in for, so that Mini can say when one begins. | Changes |
| [Say that a time to focus together begins](#say-that-a-time-to-focus-together-begins) | For Mini itself: the timer that says a planned time to focus together begins. | Changes |
| [Start the planned focus time](#start-the-planned-focus-time) | For Mini itself: the Start button on a time to focus together that has begun and that the person is in for. | Changes |
| [Replace your block lengths](#replace-your-block-lengths) | Replaces the whole list of lengths offered when a focus block begins. | Changes |
| [Take a break](#take-a-break) | Starts a break of 1 to 60 minutes, 5 when no number is given. | Changes |
| [End your break](#end-your-break) | Ends the break that is on, and does nothing when there is none. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `focus.start` (Start a focus block), `share.text` (Focus on this) and `share.url` (Focus on this).

## Sum up your focus totals

`focus.session.digest.v1`

Adds up the finished focus blocks of the last days: blocks and minutes in all, for each day and category, and the streak. Use this when the person asks how much they focused. For the blocks one by one, use focus.digest.list.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("focus.session.digest.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `days` | integer | How many days to add up, today included. 7 when left out. 1 to 90. |
| `asIs` | boolean | Only read: a block whose time is up is not ended and counted first. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `totals` | object | {completed, focusedMinutes, averageMinutes}. |
| `days` | list of objects | {date, completed, focusedMinutes} for every day. |
| `text` | string |  |

## List finished blocks

`focus.digest.list.v1`

Lists finished focus blocks one by one, newest first, with the name, category, links and the minutes planned and focused. Cancelled blocks are not in it. Use this when the person asks what they focused on. For sums, use focus.session.digest.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("focus.digest.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `sinceDays` | number | How many days back to look (default 7). 1 to 90. |
| `limit` | number | Most records to return (default 20). Focus keeps the latest 200. 1 to 200. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `digests` | list of objects |  |

## Read the time focused on a task

`focus.task.time.v1`

For Mini itself: tells Board how many minutes of finished focus blocks were for one task, and when the last one ended. It answers only Board and the person. To find blocks and their linked tasks, use focus.digest.list.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("focus.task.time.v1", { task: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `task` (needed) | string | The task's id on Board. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `minutes` | integer |  |
| `last` | number | When the last block ended, in milliseconds. |
| `since` | number | Blocks from before this are no longer counted, in milliseconds. |

## List your block lengths

`focus.presets.list.v1`

Lists the lengths offered when a focus block begins, each with a name. Use this to see them, and always before focus.presets.save.v1, which replaces the whole list.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("focus.presets.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `presets` | list of objects |  |
| `presets[].title` | string |  |
| `presets[].minutes` | integer |  |

## Start a focus block

`focus.session.start.v1`

Starts a focus block with a name and a length in minutes, 25 when none is given. Use this when the person wants to focus now. Refused while another block runs or is paused; for a rest, use focus.break.start.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.start.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | string | The name of the focus block. |
| `minutes` | integer | How long the block lasts. 10 to 180. |
| `linkedHourId` | string | The planned hour in Capital that the block is for, if there is one. |
| `category` | string | What it is counted under in Focus. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `linkedTaskId` | string | The Team board task the block is for, so Focus can offer to finish it afterwards. An id the board does not know is harmless. |
| `back` | object | From an app only: the view params that open the thing the block is about again in that app (docs/CONTRACT.md § 3.8), ids only. |
| `linkedNoteId` | string | The note that the block is about, if there is one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object | The block that began. |
| `session.title` | string |  |
| `session.status` | "active", "paused", "completed", "cancelled" |  |
| `session.startedAt` | string | ISO 8601, in UTC. |
| `session.endsAt` | string | ISO 8601, in UTC. |
| `session.durationMin` | number | minutes it was planned for. |
| `session.remainingMs` | number | what is left while it is paused. |
| `session.completedAt` | string | ISO 8601, in UTC. |
| `session.category` | string |  |
| `session.linkedTaskId` | string | the Board task it is for. |
| `session.linkedNoteId` | string | the note it is about. |
| `session.linkedHourId` | string | the Capital hour it is for. |
| `undo` | object | How to take this change back: one of Focus' own actions and its input, with what it does in a line. |

## Check on your focus block

`focus.session.status.v1`

Says whether a focus block runs or is paused, what it is about, how much time is left and how many were finished today. Use this when the person asks about the block that is on. For past days, use focus.session.digest.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.status.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `status` | "idle", "active", "paused" | idle when no block runs or is paused. |
| `session` | object | The running or paused block, else the last one. Left out when there was none. |
| `session.title` | string |  |
| `session.status` | "active", "paused", "completed", "cancelled" |  |
| `session.startedAt` | string | ISO 8601, in UTC. |
| `session.endsAt` | string | ISO 8601, in UTC. |
| `session.durationMin` | number | minutes it was planned for. |
| `session.remainingMs` | number | what is left while it is paused. |
| `session.completedAt` | string | ISO 8601, in UTC. |
| `session.category` | string |  |
| `session.linkedTaskId` | string | the Board task it is for. |
| `session.linkedNoteId` | string | the note it is about. |
| `session.linkedHourId` | string | the Capital hour it is for. |
| `remainingSeconds` | number | 0 when idle. |
| `progress` | number | 0 to 1. |
| `todayCount` | number | blocks finished today. |

## Pause your focus block

`focus.session.pause.v1`

Pauses the running focus block and keeps the time that is left. Use this when the person is interrupted and will go on. To stop for good, use focus.session.complete.v1 or focus.session.cancel.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.pause.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `expectedTimer` | object | Leave out unless you must be sure: the block as you last read it. Refused if it has changed since. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object | The block as it is now. |
| `session.title` | string |  |
| `session.status` | "active", "paused", "completed", "cancelled" |  |
| `session.startedAt` | string | ISO 8601, in UTC. |
| `session.endsAt` | string | ISO 8601, in UTC. |
| `session.durationMin` | number | minutes it was planned for. |
| `session.remainingMs` | number | what is left while it is paused. |
| `session.completedAt` | string | ISO 8601, in UTC. |
| `session.category` | string |  |
| `session.linkedTaskId` | string | the Board task it is for. |
| `session.linkedNoteId` | string | the note it is about. |
| `session.linkedHourId` | string | the Capital hour it is for. |
| `undo` | object | How to take this change back: one of Focus' own actions and its input, with what it does in a line. |

## Resume your focus block

`focus.session.resume.v1`

Goes on with the paused focus block, with the time that was left. Use this when the person is back. To start a new one, use focus.session.start.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.resume.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `expectedTimer` | object | Leave out unless you must be sure: the block as you last read it. Refused if it has changed since. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object | The block as it is now. |
| `session.title` | string |  |
| `session.status` | "active", "paused", "completed", "cancelled" |  |
| `session.startedAt` | string | ISO 8601, in UTC. |
| `session.endsAt` | string | ISO 8601, in UTC. |
| `session.durationMin` | number | minutes it was planned for. |
| `session.remainingMs` | number | what is left while it is paused. |
| `session.completedAt` | string | ISO 8601, in UTC. |
| `session.category` | string |  |
| `session.linkedTaskId` | string | the Board task it is for. |
| `session.linkedNoteId` | string | the note it is about. |
| `session.linkedHourId` | string | the Capital hour it is for. |
| `undo` | object | How to take this change back: one of Focus' own actions and its input, with what it does in a line. |

## Finish your focus block now

`focus.session.complete.v1`

Ends the running or paused focus block now and counts the minutes focused so far. Use this when the person is done early. To stop and count nothing, use focus.session.cancel.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.complete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `expectedTimer` | object | Leave out unless you must be sure: the block as you last read it. Refused if it has changed since. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object | The finished block. |
| `session.title` | string |  |
| `session.status` | "active", "paused", "completed", "cancelled" |  |
| `session.startedAt` | string | ISO 8601, in UTC. |
| `session.endsAt` | string | ISO 8601, in UTC. |
| `session.durationMin` | number | minutes it was planned for. |
| `session.remainingMs` | number | what is left while it is paused. |
| `session.completedAt` | string | ISO 8601, in UTC. |
| `session.category` | string |  |
| `session.linkedTaskId` | string | the Board task it is for. |
| `session.linkedNoteId` | string | the note it is about. |
| `session.linkedHourId` | string | the Capital hour it is for. |

## Cancel your focus block

`focus.session.cancel.v1`

Stops the running or paused focus block and counts nothing. Use this when the block should not count. To keep the time focused so far, use focus.session.complete.v1. focus.session.restore.v1 brings it back for 10 minutes.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.cancel.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `expectedTimer` | object | Leave out unless you must be sure: the block as you last read it. Refused if it has changed since. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object | The block as it is now. |
| `session.title` | string |  |
| `session.status` | "active", "paused", "completed", "cancelled" |  |
| `session.startedAt` | string | ISO 8601, in UTC. |
| `session.endsAt` | string | ISO 8601, in UTC. |
| `session.durationMin` | number | minutes it was planned for. |
| `session.remainingMs` | number | what is left while it is paused. |
| `session.completedAt` | string | ISO 8601, in UTC. |
| `session.category` | string |  |
| `session.linkedTaskId` | string | the Board task it is for. |
| `session.linkedNoteId` | string | the note it is about. |
| `session.linkedHourId` | string | the Capital hour it is for. |
| `undo` | object | How to take this change back: one of Focus' own actions and its input, with what it does in a line. |

## Bring back a cancelled block

`focus.session.restore.v1`

Brings back the focus block you just cancelled, as it was: within 10 minutes of the cancel, only if no other block has started since, and a running block only while its time has not run out.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.restore.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `expectedTimer` | object | Leave out unless you must be sure: the block as you last read it. Refused if it has changed since. |
| `status` | "active", "paused" | Whether the block was running or paused when it was cancelled. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object | The block as it is now. |
| `session.title` | string |  |
| `session.status` | "active", "paused", "completed", "cancelled" |  |
| `session.startedAt` | string | ISO 8601, in UTC. |
| `session.endsAt` | string | ISO 8601, in UTC. |
| `session.durationMin` | number | minutes it was planned for. |
| `session.remainingMs` | number | what is left while it is paused. |
| `session.completedAt` | string | ISO 8601, in UTC. |
| `session.category` | string |  |
| `session.linkedTaskId` | string | the Board task it is for. |
| `session.linkedNoteId` | string | the note it is about. |
| `session.linkedHourId` | string | the Capital hour it is for. |
| `undo` | object | How to take this change back: one of Focus' own actions and its input, with what it does in a line. |

## Add time to a focus block, or end it sooner

`focus.session.extend.v1`

Gives the running or paused focus block more minutes: 5 when no number is given. With endsAt instead, a running block ends at that time, sooner or later. Use this when the person needs more or less time. A block is at most 180 minutes long.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.extend.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `minutes` | integer | How many minutes to add, 1 to 60. A negative number takes them off again. |
| `endsAt` | string | The time a running block should end instead, as a date and time like 2026-12-24T10:55:00Z. Leave the minutes out. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `expectedTimer` | object | Leave out unless you must be sure: the block as you last read it. Refused if it has changed since. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object | The block with its new end. |
| `session.title` | string |  |
| `session.status` | "active", "paused", "completed", "cancelled" |  |
| `session.startedAt` | string | ISO 8601, in UTC. |
| `session.endsAt` | string | ISO 8601, in UTC. |
| `session.durationMin` | number | minutes it was planned for. |
| `session.remainingMs` | number | what is left while it is paused. |
| `session.completedAt` | string | ISO 8601, in UTC. |
| `session.category` | string |  |
| `session.linkedTaskId` | string | the Board task it is for. |
| `session.linkedNoteId` | string | the note it is about. |
| `session.linkedHourId` | string | the Capital hour it is for. |
| `undo` | object | How to take this change back: one of Focus' own actions and its input, with what it does in a line. |

## Rename your focus block

`focus.session.rename.v1`

Changes what the running or paused focus block is about. Its time, length and linked task stay as they are. Use this when the person says they are working on something else.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.rename.v1", { title: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string | What the block is about, on one line. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |
| `expectedTimer` | object | Leave out unless you must be sure: the block as you last read it. Refused if it has changed since. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object | The block with its new name. |
| `session.title` | string |  |
| `session.status` | "active", "paused", "completed", "cancelled" |  |
| `session.startedAt` | string | ISO 8601, in UTC. |
| `session.endsAt` | string | ISO 8601, in UTC. |
| `session.durationMin` | number | minutes it was planned for. |
| `session.remainingMs` | number | what is left while it is paused. |
| `session.completedAt` | string | ISO 8601, in UTC. |
| `session.category` | string |  |
| `session.linkedTaskId` | string | the Board task it is for. |
| `session.linkedNoteId` | string | the note it is about. |
| `session.linkedHourId` | string | the Capital hour it is for. |
| `undo` | object | How to take this change back: one of Focus' own actions and its input, with what it does in a line. |

## End a focus block whose time is up

`focus.session.alarm.v1`

For Mini itself: the timer that ends a focus block whose time is up, or says that a break is over. To end a block, use focus.session.complete.v1; to end a break, use focus.break.end.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.alarm.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `startedAt` | string | When the block that the timer is for began. |
| `endsAt` | string | When that block should end. |
| `breakUntil` | number | When the break is over, in milliseconds since 1970. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Keep my times to focus together

`focus.together.times.v1`

For Mini itself: Focus hands over the times to focus together that the person said they are in for, so that Mini can say when one begins. Nothing starts by itself. To start a block now, use focus.session.start.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.together.times.v1", { times: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `times` (needed) | list of objects | The planned times: start and end in milliseconds since 1970, what it is for, and how many others are in. At most 40. |
| `times[].start` | integer |  |
| `times[].end` | integer |  |
| `times[].words` | string |  |
| `times[].others` | integer |  |
| `place` | string | The team or project they were planned in. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `times` | integer |  |

## Say that a time to focus together begins

`focus.together.due.v1`

For Mini itself: the timer that says a planned time to focus together begins. To start a block now, use focus.session.start.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.together.due.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `shown` | boolean |  |

## Start the planned focus time

`focus.together.start.v1`

For Mini itself: the Start button on a time to focus together that has begun and that the person is in for. The block ends when everyone's does. To start any other block, use focus.session.start.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.together.start.v1", { start: 1 });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `start` (needed) | integer | When the time began, in milliseconds since 1970. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object |  |

## Replace your block lengths

`focus.presets.save.v1`

Replaces the whole list of lengths offered when a focus block begins. Use this when the person wants to add, change or remove a length: read focus.presets.list.v1 first and send every length they keep. For one block of another length, use focus.session.start.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.presets.save.v1", { presets: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `presets` (needed) | list of objects | The whole new list, in the order to show it. A length that is not in it is gone. |
| `presets[].title` | string | The name shown for this length, such as Deep block. |
| `presets[].minutes` | integer | How long it is, in minutes. 15 to 180. |
| `expectedPresets` | list of objects | The list as you read it before the change. Refused if it has changed since. |
| `expectedPresets[].title` | string | The name shown for this length, such as Deep block. |
| `expectedPresets[].minutes` | integer | How long it is, in minutes. 15 to 180. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Take a break

`focus.break.start.v1`

Starts a break of 1 to 60 minutes, 5 when no number is given. Mini shows the time left and says when it is over. Use this when the person wants a rest. Refused while a focus block runs or is paused; to rest inside one, use focus.session.pause.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.break.start.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `minutes` | integer | How long the break lasts, in minutes. 1 to 60. |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `until` | number | When it is over, in milliseconds. |
| `minutes` | integer |  |

## End your break

`focus.break.end.v1`

Ends the break that is on, and does nothing when there is none. Use this when the person is back. To start working, use focus.session.start.v1 after it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.break.end.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string | Leave out unless you were given it: the workspace that must still be active, or the action is refused. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ended` | boolean |  |
