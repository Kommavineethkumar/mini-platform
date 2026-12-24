# Focus: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

A calm focus timer. Private, unless you let your team see when you are focusing, plan a time together or leave someone a note. Its id is `dev.mini.focus`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Session Digest](#session-digest) | Summary view: totals, focused minutes per day, categories and streak over the last days, built from the same records as focus.digest.list.v1. | Reads |
| [Digest List](#digest-list) | Per-session records of completed focus blocks (title, category, links, planned and focused minutes, one-line summary), newest first. | Reads |
| [Presets List](#presets-list) | Manage your private focus blocks. | Reads |
| [Session Start](#session-start) | Manage your private focus blocks. | Changes |
| [Session Status](#session-status) | Manage your private focus blocks. | Changes |
| [Session Pause](#session-pause) | Manage your private focus blocks. | Changes |
| [Session Resume](#session-resume) | Manage your private focus blocks. | Changes |
| [Session Complete](#session-complete) | Manage your private focus blocks. | Changes |
| [Session Cancel](#session-cancel) | Manage your private focus blocks. | Changes |
| [Bring back a cancelled block](#bring-back-a-cancelled-block) | Brings back the focus block you just cancelled, as it was: within 10 minutes of the cancel, only if no other block has started since, and a running block only while its time has not run out. | Changes |
| [Add time to a focus block, or end it sooner](#add-time-to-a-focus-block-or-end-it-sooner) | Gives the running or paused focus block more minutes: 5 when no number is given. | Changes |
| [Say what a focus block is about](#say-what-a-focus-block-is-about) | Changes the name of the running or paused focus block. | Changes |
| [Keep my times to focus together](#keep-my-times-to-focus-together) | Focus hands over the times to focus together that the person said they are in for, so that the island can say when one begins. | Changes |
| [Start the planned focus time](#start-the-planned-focus-time) | Start your own block for a time to focus together that has begun and that you said you are in for. | Changes |
| [Presets Save](#presets-save) | Manage your private focus blocks. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `focus.start` (Start a focus block), `share.text` (Focus on this) and `share.url` (Focus on this).

## Session Digest

`focus.session.digest.v1`

Summary view: totals, focused minutes per day, categories and streak over the last days, built from the same records as focus.digest.list.v1. `text` says it in words, without what a block was about.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("focus.session.digest.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `days` | integer | 1 to 90. |
| `asIs` | boolean | Only read: a block whose time is up is not ended and counted first. |
| `expectedWorkspace` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `totals` | object | {completed, focusedMinutes, averageMinutes}. |
| `days` | list of objects | {date, completed, focusedMinutes} for every day. |
| `text` | string |  |

## Digest List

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

## Presets List

`focus.presets.list.v1`

Manage your private focus blocks.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("focus.presets.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.presets.list.v1`.

## Session Start

`focus.session.start.v1`

Manage your private focus blocks.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.start.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | string |  |
| `minutes` | integer | 10 to 180. |
| `linkedHourId` | string |  |
| `category` | string |  |
| `expectedWorkspace` | string |  |
| `linkedTaskId` | string | The Team board task the block is for, so Focus can offer to finish it afterwards. An id the board does not know is harmless. |
| `back` | object | From an app only: the view params that open the thing the block is about again in that app (docs/CONTRACT.md § 3.8), ids only. |
| `linkedNoteId` | string |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.session.start.v1`.

## Session Status

`focus.session.status.v1`

Manage your private focus blocks.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.status.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.session.status.v1`.

## Session Pause

`focus.session.pause.v1`

Manage your private focus blocks.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.pause.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.session.pause.v1`.

## Session Resume

`focus.session.resume.v1`

Manage your private focus blocks.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.resume.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.session.resume.v1`.

## Session Complete

`focus.session.complete.v1`

Manage your private focus blocks.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.complete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.session.complete.v1`.

## Session Cancel

`focus.session.cancel.v1`

Manage your private focus blocks.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("focus.session.cancel.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `expectedWorkspace` | string |  |
| `expectedTimer` | object | The timer as you last saw it; the action refuses if it has changed since. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.session.cancel.v1`.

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

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.session.restore.v1`.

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

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.session.extend.v1`.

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

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.session.rename.v1`.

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

## Presets Save

`focus.presets.save.v1`

Manage your private focus blocks.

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

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call focus.presets.save.v1`.
