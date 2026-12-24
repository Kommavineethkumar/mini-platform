# Focus: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

A calm focus timer. Private, unless you let your team see when you are focusing, plan a time together, say what you want to finish in a shared block, leave someone a note or choose who may reach you while you focus. Its id is `dev.mini.focus`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Sum up your focus blocks](#sum-up-your-focus-blocks) | Summary view: totals, focused minutes per day, categories and streak over the last days, built from the same records as focus.digest.list.v1. | Reads |
| [List finished focus blocks](#list-finished-focus-blocks) | Per-session records of completed focus blocks (title, category, links, planned and focused minutes, one-line summary), newest first. | Reads |
| [List focus presets](#list-focus-presets) | The lengths offered when a focus block begins, each with a name. | Reads |
| [Start a focus block](#start-a-focus-block) | Starts a focus block with a name and a length in minutes, 25 when none is given. | Changes |
| [Check on your focus block](#check-on-your-focus-block) | Says whether a focus block runs or is paused, what it is about, how much time is left and how many were finished today. | Changes |
| [Pause your focus block](#pause-your-focus-block) | Pauses the running focus block. | Changes |
| [Resume your focus block](#resume-your-focus-block) | Goes on with the paused focus block, with the time that was left. | Changes |
| [Finish your focus block](#finish-your-focus-block) | Ends the running or paused focus block as done, and counts it. | Changes |
| [Cancel your focus block](#cancel-your-focus-block) | Stops the running or paused focus block without counting it. | Changes |
| [Bring back a cancelled block](#bring-back-a-cancelled-block) | Brings back the focus block you just cancelled, as it was: within 10 minutes of the cancel, only if no other block has started since, and a running block only while its time has not run out. | Changes |
| [Add time to a focus block, or end it sooner](#add-time-to-a-focus-block-or-end-it-sooner) | Gives the running or paused focus block more minutes: 5 when no number is given. | Changes |
| [Say what a focus block is about](#say-what-a-focus-block-is-about) | Changes the name of the running or paused focus block. | Changes |
| [Keep my times to focus together](#keep-my-times-to-focus-together) | Focus hands over the times to focus together that the person said they are in for, so that the island can say when one begins. | Changes |
| [Start the planned focus time](#start-the-planned-focus-time) | Start your own block for a time to focus together that has begun and that you said you are in for. | Changes |
| [Save focus presets](#save-focus-presets) | Replaces the lengths offered when a focus block begins. | Changes |
| [Take a break](#take-a-break) | Starts a break of 1 to 60 minutes (5 when no number is given). | Changes |
| [End the break](#end-the-break) | Ends the break that is on. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `focus.start` (Start a focus block), `share.text` (Focus on this) and `share.url` (Focus on this).

## Sum up your focus blocks

`focus.session.digest.v1`

Summary view: totals, focused minutes per day, categories and streak over the last days, built from the same records as focus.digest.list.v1. `text` says it in words, without what a block was about.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("focus.session.digest.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `days` | integer | How many days back to add up. 1 to 90. |
| `asIs` | boolean | Only read: a block whose time is up is not ended and counted first. |
| `expectedWorkspace` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `totals` | object | {completed, focusedMinutes, averageMinutes}. |
| `days` | list of objects | {date, completed, focusedMinutes} for every day. |
| `text` | string |  |

## List finished focus blocks

`focus.digest.list.v1`

Per-session records of completed focus blocks (title, category, links, planned and focused minutes, one-line summary), newest first. Cancelled sessions are not included.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("focus.digest.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `sinceDays` | number | How many days back to look (default 7). 1 to 90. |
| `limit` | number | Most records to return (default 20). Focus keeps the latest 200. 1 to 200. |
| `expectedWorkspace` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `digests` | list of objects |  |

## List focus presets

`focus.presets.list.v1`

The lengths offered when a focus block begins, each with a name.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("focus.presets.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `presets` | list of objects |  |
| `presets[].title` | string |  |
| `presets[].minutes` | integer |  |

## Start a focus block

`focus.session.start.v1`

Starts a focus block with a name and a length in minutes, 25 when none is given. Refused while another block runs or is paused.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.start.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | string | The name of the focus block. |
| `minutes` | integer | How long the block lasts. 10 to 180. |
| `linkedHourId` | string |  |
| `category` | string | What it is counted under in Focus. |
| `expectedWorkspace` | string |  |
| `linkedTaskId` | string | The Team board task the block is for, so Focus can offer to finish it afterwards. An id the board does not know is harmless. |
| `back` | object | From an app only: the view params that open the thing the block is about again in that app (docs/CONTRACT.md § 3.8), ids only. |
| `linkedNoteId` | string |  |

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

Says whether a focus block runs or is paused, what it is about, how much time is left and how many were finished today.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.status.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |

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

Pauses the running focus block. The time that is left is kept.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.pause.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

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

Goes on with the paused focus block, with the time that was left.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.resume.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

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

## Finish your focus block

`focus.session.complete.v1`

Ends the running or paused focus block as done, and counts it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.complete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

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

Stops the running or paused focus block without counting it. focus.session.restore.v1 brings it back for 10 minutes.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.cancel.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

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
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |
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

Gives the running or paused focus block more minutes: 5 when no number is given. With endsAt instead, a running block ends at that time, sooner or later than it would have. A block is at most 180 minutes long.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.extend.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `minutes` | integer | How many minutes to add, 1 to 60. A negative number takes them off again. |
| `endsAt` | string | The time a running block should end instead, as a date and time like 2026-12-24T10:55:00Z. Leave the minutes out. |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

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

## Say what a focus block is about

`focus.session.rename.v1`

Changes the name of the running or paused focus block. Its time, its length and its linked task stay as they are.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.rename.v1", { title: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string | What the block is about, on one line. |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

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

## Keep my times to focus together

`focus.together.times.v1`

Focus hands over the times to focus together that the person said they are in for, so that the island can say when one begins. Nothing starts by itself.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.together.times.v1", { times: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `times` (needed) | list of objects | At most 40. |
| `times[].start` | integer |  |
| `times[].end` | integer |  |
| `times[].words` | string |  |
| `times[].others` | integer |  |
| `place` | string | The team or project they were planned in. |
| `expectedWorkspace` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `times` | integer |  |

## Start the planned focus time

`focus.together.start.v1`

Start your own block for a time to focus together that has begun and that you said you are in for. It ends when everyone's does.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.together.start.v1", { start: 1 });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `start` (needed) | integer | When the time began, in milliseconds since 1970. |
| `expectedWorkspace` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object |  |

## Save focus presets

`focus.presets.save.v1`

Replaces the lengths offered when a focus block begins.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.presets.save.v1", { presets: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `presets` (needed) | list of objects |  |
| `expectedPresets` | list of objects | The saved preset list reviewed before replacing it. |
| `expectedWorkspace` | string |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Take a break

`focus.break.start.v1`

Starts a break of 1 to 60 minutes (5 when no number is given). Mini shows the time left and says when it is over. Refused while a focus block is on.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.break.start.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `minutes` | integer | 1 to 60. |
| `expectedWorkspace` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `until` | number | When it is over, in milliseconds. |
| `minutes` | integer |  |

## End the break

`focus.break.end.v1`

Ends the break that is on. Does nothing when there is none.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.break.end.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ended` | boolean |  |
