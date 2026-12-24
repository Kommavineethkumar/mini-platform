# Check-ins: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Agree on check-in days and on questions of your team’s own, share project check-ins, reply to them, see what is in the way and who is helping, ask a teammate about a blocker and get a one-press answer, bring it to a meeting so that everyone sees where it will be talked about, turn a blocker into a task, hand over what is yours before you are away, not wait for whoever is away, go round them together, and sign off a release. Its id is `dev.mini.checkin`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Draft a check-in](#draft-a-check-in) | Drafts a check-in from your tasks: what was finished since your last check-in (or in the last 7 days), what is likely next, at most 7, and what is blocked. | Reads |
| [List who has what while somebody is away](#list-who-has-what-while-somebody-is-away) | What teammates who are away handed over in this project, the day each is back, who has or was asked to take each thing, and what is with nobody. | Reads |
| [Preview a recurring project check](#preview-a-recurring-project-check) | Shows what a weekly check of overdue test tasks and stale reviews would gather, who would read it and when it runs, without saving anything. | Reads |
| [List recurring project checks](#list-recurring-project-checks) | Recurring checks with when they run next, what each run gathered, what failed and who saw the result. | Reads |
| [Schedule a recurring project check](#schedule-a-recurring-project-check) | Saves and schedules the previewed check for the current project. | Changes |
| [Pause or resume a recurring project check](#pause-or-resume-a-recurring-project-check) | Pauses or resumes a recurring project check. | Changes |
| [Remind on a check-in day](#remind-on-a-check-in-day) | Runs on the timer a person turned on. | Changes |
| [Remove a recurring project check](#remove-a-recurring-project-check) | Removes a recurring project check and its schedule. | Changes |
| [Post a check-in](#post-a-check-in) | Posts a project check-in or saves one locally. | Sends |
| [Run a recurring project check](#run-a-recurring-project-check) | Runs this week's window or retries the explicitly selected failed period of a recurring project check. | Sends |
| [Approve a recurring check's digest](#approve-a-recurring-checks-digest) | The owner approves a digest that waits for them (the first one, or one whose audience grew) and publishes it to the project. | Sends |

## Draft a check-in

`checkin.draft.v1`

Drafts a check-in from your tasks: what was finished since your last check-in (or in the last 7 days), what is likely next, at most 7, and what is blocked. summary says what it went by, and more lists the other open tasks.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("checkin.draft.v1", {});
```

It takes nothing.

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## List who has what while somebody is away

`checkin.handovers.list.v1`

What teammates who are away handed over in this project, the day each is back, who has or was asked to take each thing, and what is with nobody. Goes by what this computer last saw, so `known` is false until Check-ins has been open here.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("checkin.handovers.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `known` | boolean |  |
| `handovers` | list |  |
| `untrusted` | object |  |

## Preview a recurring project check

`checkin.check.preview.v1`

Shows what a weekly check of overdue test tasks and stale reviews would gather, who would read it and when it runs, without saving anything.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("checkin.check.preview.v1", { weekday: 1, time: "…", timeZone: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `weekday` (needed) | integer | 0 to 6. |
| `time` (needed) | string |  |
| `timeZone` (needed) | string |  |
| `title` | string |  |
| `filters` | object |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## List recurring project checks

`checkin.check.list.v1`

Recurring checks with when they run next, what each run gathered, what failed and who saw the result.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("checkin.check.list.v1", {});
```

It takes nothing.

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Schedule a recurring project check

`checkin.check.save.v1`

Saves and schedules the previewed check for the current project. Its first digest waits for the owner's approval.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("checkin.check.save.v1", { weekday: 1, time: "…", timeZone: "…", previewHash: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `weekday` (needed) | integer | 0 to 6. |
| `time` (needed) | string |  |
| `timeZone` (needed) | string |  |
| `title` | string |  |
| `filters` | object |  |
| `id` | string |  |
| `previewHash` (needed) | string |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Pause or resume a recurring project check

`checkin.check.pause.v1`

Pauses or resumes a recurring project check.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("checkin.check.pause.v1", { checkId: "<its id>", paused: true });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `checkId` (needed) | string |  |
| `paused` (needed) | boolean |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Remind on a check-in day

`checkin.days.remind.v1`

Runs on the timer a person turned on. For a project's check-in days it shows one line in Mini half an hour before, unless they have checked in, said Not today or are away by their own Schedule. In a personal workspace it shows one line at the time they chose, unless they have checked in that day. Called any other way it does nothing.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("checkin.days.remind.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `who` | string | At most 200 characters. |
| `zone` | string | At most 64 characters. |
| `place` | string | At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `shown` | boolean |  |

## Remove a recurring project check

`checkin.check.remove.v1`

Removes a recurring project check and its schedule.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("checkin.check.remove.v1", { checkId: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `checkId` (needed) | string |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Post a check-in

`checkin.post.v1`

Posts a project check-in or saves one locally.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.**

```js
const out = await ctx.invoke("checkin.post.v1", { health: "on_track" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `done` | string |  |
| `next` | string |  |
| `blockers` | string |  |
| `health` (needed) | "on_track", "at_risk", "off_track" |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Run a recurring project check

`checkin.check.run.v1`

Runs this week's window or retries the explicitly selected failed period of a recurring project check. Publishes only inside Mini, as a project update, and only after the owner approved.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.**

```js
const out = await ctx.invoke("checkin.check.run.v1", { checkId: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `checkId` (needed) | string |  |
| `scheduledFor` | number |  |
| `retryPeriod` | string |  |
| `trigger` | "manual", "retry" |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Approve a recurring check's digest

`checkin.check.approve.v1`

The owner approves a digest that waits for them (the first one, or one whose audience grew) and publishes it to the project.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.**

```js
const out = await ctx.invoke("checkin.check.approve.v1", { checkId: "<its id>", period: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `checkId` (needed) | string |  |
| `period` (needed) | string |  |
| `reviewedScopeHash` | string |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.
