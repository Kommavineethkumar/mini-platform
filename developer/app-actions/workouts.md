# Workouts: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Write down your sets, runs and other exercise in seconds, see what you did last time beside today, and look back at how each exercise is going. Its id is `dev.mini.workouts`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List recent workouts](#list-recent-workouts) | Use this when someone asks what they did lately, this week or on a day. | Reads |
| [See one workout](#see-one-workout) | Use this to read one workout again by its id. | Reads |
| [List exercises](#list-exercises) | Use this to see which exercises someone keeps and when each was last done, the latest first. | Reads |
| [See how one exercise is going](#see-how-one-exercise-is-going) | Use this when someone asks what they did last time or how an exercise is going: every time it was done, newest first, and the best ever. | Reads |
| [List workout plans](#list-workout-plans) | Use this when someone asks which plans they have or what is in one. | Reads |
| [See the workout under way](#see-the-workout-under-way) | Use this to see whether a workout is under way and what is written down in it so far. | Reads |
| [See the last time of some exercises](#see-the-last-time-of-some-exercises) | Used by the Workouts view to show last time's sets beside today's. | Reads |
| [See the units and the rest timer](#see-the-units-and-the-rest-timer) | Use this to see whether weights are in kg or lb, distances in km or miles, and how long the rest timer is. | Reads |
| [Export all workouts as a table](#export-all-workouts-as-a-table) | Use this when someone wants all their workouts as a CSV table: one row for each set. | Reads |
| [Check a file of workouts before importing](#check-a-file-of-workouts-before-importing) | Says what importing a file would add, which workouts are already here and which rows are left out and why. | Reads |
| [See the last import of workouts](#see-the-last-import-of-workouts) | The last file that was imported and can still be taken back, when there is one. | Reads |
| [List kept copies](#list-kept-copies) | Use this when workouts, plans or exercises are missing after Mini said that some could not be read. | Reads |
| [Get a kept copy as a file](#get-a-kept-copy-as-a-file) | Use this when a kept copy cannot be read and someone wants to save it themselves: a name for the file and the copy as it was kept. | Reads |
| [Name workouts and plans for a link](#name-workouts-and-plans-for-a-link) | For links between items of different apps: what the workouts and plans with these keys are called, or which ones a few words find: their title and day, never the sets. | Reads |
| [Write down a workout](#write-down-a-workout) | Use this when someone says what exercise they did: “ran 5 km in 28 min yesterday”, “bench press 60 kg 3x8, row 50 kg 3x10”. | Changes |
| [Change a workout](#change-a-workout) | Use this to correct a workout that is written down: its day, name, note or sets. | Changes |
| [Delete a workout](#delete-a-workout) | Use this when someone asks to delete one workout. | Changes |
| [Bring back what was deleted](#bring-back-what-was-deleted) | Use this to undo a delete: of a workout, a plan, an exercise, or a workout under way. | Changes |
| [Add or rename an exercise](#add-or-rename-an-exercise) | Use this to add an exercise to someone's list, or with an id to give one another name. | Changes |
| [Delete an exercise](#delete-an-exercise) | Use this only when someone asks to delete an exercise and everything written down for it. | Changes |
| [Save a workout plan](#save-a-workout-plan) | Use this to make a plan of exercises, or with an id to change one. | Changes |
| [Delete a workout plan](#delete-a-workout-plan) | Use this when someone asks to delete a plan. | Changes |
| [Put the plans in order](#put-the-plans-in-order) | Use this to change the order of the plans. | Changes |
| [Begin a workout](#begin-a-workout) | Use this when someone wants to begin a workout now: from a plan, from one they did before, or empty. | Changes |
| [Save the workout under way](#save-the-workout-under-way) | Used by the Workouts view itself while the person writes down their sets. | Changes |
| [Finish the workout under way](#finish-the-workout-under-way) | Use this when someone says they are done with the workout under way. | Changes |
| [Discard the workout under way](#discard-the-workout-under-way) | Use this when someone does not want to keep the workout under way. | Changes |
| [Change the units or the rest timer](#change-the-units-or-the-rest-timer) | Use this when someone wants other units, or a rest timer between sets. | Changes |
| [Import workouts from a file](#import-workouts-from-a-file) | Adds the workouts of a CSV file from Strong, Hevy or FitNotes, one that Workouts saved, or any table with a date, an exercise and numbers. | Changes |
| [Take back imported workouts](#take-back-imported-workouts) | Removes the workouts one import added, and the exercises it brought that nothing else uses. | Changes |
| [Bring back a kept copy](#bring-back-a-kept-copy) | Use this when someone wants back what a kept copy holds. | Changes |
| [Delete a kept copy](#delete-a-kept-copy) | Use this only when someone asks to delete a kept copy. | Deletes |

## List recent workouts

`workouts.recent.v1`

Use this when someone asks what they did lately, this week or on a day. Their workouts, newest first, with every set.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.recent.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `limit` | integer | How many, 20 when left out. 1 to 200. |
| `before` | string | The next of the last answer, for the ones before it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `workouts` | list of objects |  |
| `workouts[].id` | string |  |
| `workouts[].date` | string |  |
| `workouts[].name` | string | What the person called it, or empty. |
| `workouts[].title` | string | The name, or else its exercises. |
| `workouts[].note` | string |  |
| `workouts[].exercises` | list of objects |  |
| `workouts[].exercises[].id` | string |  |
| `workouts[].exercises[].name` | string |  |
| `workouts[].exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `workouts[].exercises[].sets` | list of objects |  |
| `workouts[].exercises[].text` | string | Its sets in words, in the person's units. |
| `workouts[].text` | string |  |
| `thisWeek` | integer | How many of these are from this week, up to today. |
| `next` | string | Give it as before to go on. |
| `text` | string |  |

## See one workout

`workouts.get.v1`

Use this to read one workout again by its id.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.get.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `workout` | object |  |
| `workout.id` | string |  |
| `workout.date` | string |  |
| `workout.name` | string | What the person called it, or empty. |
| `workout.title` | string | The name, or else its exercises. |
| `workout.note` | string |  |
| `workout.exercises` | list of objects |  |
| `workout.exercises[].id` | string |  |
| `workout.exercises[].name` | string |  |
| `workout.exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `workout.exercises[].sets` | list of objects |  |
| `workout.exercises[].text` | string | Its sets in words, in the person's units. |
| `workout.text` | string |  |

## List exercises

`workouts.exercise.list.v1`

Use this to see which exercises someone keeps and when each was last done, the latest first.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.exercise.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `exercises` | list of objects |  |
| `exercises[].id` | string |  |
| `exercises[].name` | string |  |
| `exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `exercises[].last` | string | The last day it was done. |

## See how one exercise is going

`workouts.exercise.history.v1`

Use this when someone asks what they did last time or how an exercise is going: every time it was done, newest first, and the best ever. It says what was; do not turn it into advice on how much to lift.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.exercise.history.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string | Bench press. |
| `limit` | integer | How many times, 20 when left out. 1 to 2000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `exercise` | object |  |
| `exercise.id` | string |  |
| `exercise.name` | string |  |
| `exercise.kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `count` | integer | In how many workouts it is. |
| `best` | list of objects |  |
| `best[].label` | string |  |
| `best[].text` | string |  |
| `best[].detail` | string | The set it was, where text does not say. |
| `best[].date` | string |  |
| `best[].workout` | string |  |
| `entries` | list of objects |  |
| `entries[].workout` | string | The id of the workout. |
| `entries[].date` | string |  |
| `entries[].sets` | list of objects |  |
| `entries[].sets[].weight` | number | In weightUnit. |
| `entries[].sets[].weightUnit` | "kg", "lb" |  |
| `entries[].sets[].reps` | integer |  |
| `entries[].sets[].distance` | number | In distanceUnit. |
| `entries[].sets[].distanceUnit` | "km", "mi", "m" |  |
| `entries[].sets[].seconds` | integer |  |
| `entries[].text` | string |  |
| `text` | string |  |

## List workout plans

`workouts.plan.list.v1`

Use this when someone asks which plans they have or what is in one.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.plan.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `plans` | list of objects |  |
| `plans[].id` | string |  |
| `plans[].name` | string |  |
| `plans[].exercises` | list of objects |  |
| `plans[].exercises[].id` | string |  |
| `plans[].exercises[].name` | string |  |
| `plans[].exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `plans[].exercises[].sets` | integer |  |
| `plans[].exercises[].each` | object | What each set is, without a weight. |
| `plans[].exercises[].text` | string |  |
| `plans[].text` | string |  |
| `text` | string |  |

## See the workout under way

`workouts.current.get.v1`

Use this to see whether a workout is under way and what is written down in it so far.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.current.get.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `current` | object or null |  |
| `current.id` | string |  |
| `current.rev` | integer |  |
| `current.date` | string |  |
| `current.startedAt` | integer |  |
| `current.name` | string |  |
| `current.note` | string |  |
| `current.rest` | object |  |
| `current.rest.ends` | integer |  |
| `current.rest.seconds` | integer |  |
| `current.items` | list of objects |  |
| `current.items[].key` | string |  |
| `current.items[].ex` | string | The id of the exercise. |
| `current.items[].target` | object |  |
| `current.items[].sets` | list of objects |  |
| `exercises` | list of objects |  |
| `exercises[].id` | string |  |
| `exercises[].name` | string |  |
| `exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `last` | list of objects | The last time each exercise was done. |
| `last[].exercise` | string | Its id. |
| `last[].date` | string |  |
| `last[].sets` | list of objects |  |
| `last[].sets[].weight` | number | In weightUnit. |
| `last[].sets[].weightUnit` | "kg", "lb" |  |
| `last[].sets[].reps` | integer |  |
| `last[].sets[].distance` | number | In distanceUnit. |
| `last[].sets[].distanceUnit` | "km", "mi", "m" |  |
| `last[].sets[].seconds` | integer |  |

## See the last time of some exercises

`workouts.last.v1`

Used by the Workouts view to show last time's sets beside today's.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.last.v1", { exercises: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `exercises` (needed) | list of strings | Their ids. |
| `upTo` | string | Look no later than this day. |
| `except` | string | The id of a workout to leave out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | list of objects | The last time each exercise was done. |
| `last[].exercise` | string | Its id. |
| `last[].date` | string |  |
| `last[].sets` | list of objects |  |
| `last[].sets[].weight` | number | In weightUnit. |
| `last[].sets[].weightUnit` | "kg", "lb" |  |
| `last[].sets[].reps` | integer |  |
| `last[].sets[].distance` | number | In distanceUnit. |
| `last[].sets[].distanceUnit` | "km", "mi", "m" |  |
| `last[].sets[].seconds` | integer |  |

## See the units and the rest timer

`workouts.setup.get.v1`

Use this to see whether weights are in kg or lb, distances in km or miles, and how long the rest timer is.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.setup.get.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `weightUnit` | "kg", "lb" |  |
| `distanceUnit` | "km", "mi" |  |
| `restSeconds` | integer |  |
| `decided` | boolean |  |
| `weekStart` | integer | The day their weeks begin on, 1 for Monday to 7 for Sunday. |

## Export all workouts as a table

`workouts.export.v1`

Use this when someone wants all their workouts as a CSV table: one row for each set.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.export.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |
| `csv` | string |  |
| `rows` | integer |  |
| `workouts` | integer |  |

## Check a file of workouts before importing

`workouts.import.preview.v1`

Says what importing a file would add, which workouts are already here and which rows are left out and why. Use this when the person has such a file, before workouts.import.v1. Changes nothing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.import.preview.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. At most 4000000 characters. |
| `dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. |
| `weightUnit` | "kg", "lb" | What weights are in when the file does not say. Left out, the person's own unit. |
| `distanceUnit` | "km", "mi" | What distances are in when the file does not say. Left out, the person's own unit. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `adds` | integer |  |
| `message` | string |  |
| `sample` | list of list of stringss | The first of what would be added. |
| `notes` | list of strings | What is already here and what does not come along. |
| `leftOut` | integer |  |
| `leftReasons` | list of strings |  |
| `leftRows` | list of objects |  |
| `leftRows[].line` | integer |  |
| `leftRows[].text` | string |  |
| `leftRows[].reason` | string |  |
| `from` | string | The app it came from, like Strong, when that is known. |
| `dayFirst` | boolean |  |
| `dayExample` | object | A date that fits both ways, and how it was read. |
| `dayExample.text` | string |  |
| `dayExample.date` | string |  |
| `asksWeight` | boolean | True when the file has weights without a unit. |
| `weightUnit` | string |  |
| `asksDistance` | boolean |  |
| `distanceUnit` | string |  |

## See the last import of workouts

`workouts.import.last.v1`

The last file that was imported and can still be taken back, when there is one. Use this when the person asks to undo an import, for its id.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.import.last.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object |  |
| `last.id` | string |  |
| `last.name` | string |  |
| `last.count` | integer |  |
| `last.at` | integer |  |

## List kept copies

`workouts.copy.list.v1`

Use this when workouts, plans or exercises are missing after Mini said that some could not be read. The copies Mini kept of them, newest first, with how much in each can come back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.copy.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `copies` | list of objects |  |
| `copies[].id` | string |  |
| `copies[].what` | string | Like: Workouts in December 2026. |
| `copies[].at` | integer | When it was kept, in unix milliseconds. |
| `copies[].back` | integer | How many things in it can come back now. |
| `copies[].says` | string | The same in words, with what cannot be read. |

## Get a kept copy as a file

`workouts.copy.file.v1`

Use this when a kept copy cannot be read and someone wants to save it themselves: a name for the file and the copy as it was kept.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.copy.file.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | From workouts.copy.list.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |
| `text` | string |  |

## Name workouts and plans for a link

`workouts.linked.items.v1`

For links between items of different apps: what the workouts and plans with these keys are called, or which ones a few words find: their title and day, never the sets. Only Mini's own linking asks this. To find out more, use workouts.get.v1 or workouts.plan.list.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("workouts.linked.items.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `keys` | list of strings | The items to name, by their keys. One that is gone, or that the caller may not see, is left out of the answer. At most 100. |
| `query` | string | In place of keys: words of the item's name. At most 200 characters. |
| `limit` | integer | With query: the most to answer. 8 when left out. 1 to 20. |
| `unattended` | boolean | Filled in by the Agent for a run that nobody is in. Leave it out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of objects |  |
| `items[].key` | string |  |
| `items[].title` | string |  |
| `items[].kind` | string |  |
| `items[].detail` | string |  |

## Write down a workout

`workouts.log.v1`

Use this when someone says what exercise they did: “ran 5 km in 28 min yesterday”, “bench press 60 kg 3x8, row 50 kg 3x10”. Give their words as text, or exercises with their sets. It is for what was done, not for a plan, and says how it was understood.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.log.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | One line, like: bench press 60 kg 3x8, plank 1 min yesterday. At most 600 characters. |
| `date` | string | The day as YYYY-MM-DD, today when left out. |
| `name` | string | What to call it, like Upper body. |
| `note` | string |  |
| `exercises` | list of objects |  |
| `exercises[].id` | string | Of an exercise they have. |
| `exercises[].name` | string | Bench press. |
| `exercises[].kind` | "weight", "reps", "time", "distance" | Only for a new exercise, when its sets do not say it. |
| `exercises[].sets` | list of objects |  |
| `exercises[].sets[].weight` | number | In weightUnit. |
| `exercises[].sets[].weightUnit` | "kg", "lb" |  |
| `exercises[].sets[].reps` | integer |  |
| `exercises[].sets[].distance` | number | In distanceUnit. |
| `exercises[].sets[].distanceUnit` | "km", "mi", "m" |  |
| `exercises[].sets[].seconds` | integer |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `workout` | object |  |
| `workout.id` | string |  |
| `workout.date` | string |  |
| `workout.name` | string | What the person called it, or empty. |
| `workout.title` | string | The name, or else its exercises. |
| `workout.note` | string |  |
| `workout.exercises` | list of objects |  |
| `workout.exercises[].id` | string |  |
| `workout.exercises[].name` | string |  |
| `workout.exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `workout.exercises[].sets` | list of objects |  |
| `workout.exercises[].text` | string | Its sets in words, in the person's units. |
| `workout.text` | string |  |
| `message` | string |  |
| `undo` | object or null | The action that takes this back. |

## Change a workout

`workouts.update.v1`

Use this to correct a workout that is written down: its day, name, note or sets. Exercises replace all that were there.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |
| `date` | string | YYYY-MM-DD. |
| `name` | string |  |
| `note` | string |  |
| `exercises` | list of objects |  |
| `exercises[].id` | string | Of an exercise they have. |
| `exercises[].name` | string | Bench press. |
| `exercises[].kind` | "weight", "reps", "time", "distance" | Only for a new exercise, when its sets do not say it. |
| `exercises[].sets` | list of objects |  |
| `exercises[].sets[].weight` | number | In weightUnit. |
| `exercises[].sets[].weightUnit` | "kg", "lb" |  |
| `exercises[].sets[].reps` | integer |  |
| `exercises[].sets[].distance` | number | In distanceUnit. |
| `exercises[].sets[].distanceUnit` | "km", "mi", "m" |  |
| `exercises[].sets[].seconds` | integer |  |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `workout` | object |  |
| `workout.id` | string |  |
| `workout.date` | string |  |
| `workout.name` | string | What the person called it, or empty. |
| `workout.title` | string | The name, or else its exercises. |
| `workout.note` | string |  |
| `workout.exercises` | list of objects |  |
| `workout.exercises[].id` | string |  |
| `workout.exercises[].name` | string |  |
| `workout.exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `workout.exercises[].sets` | list of objects |  |
| `workout.exercises[].text` | string | Its sets in words, in the person's units. |
| `workout.text` | string |  |
| `message` | string |  |
| `undo` | object | The action that takes this back. |

## Delete a workout

`workouts.delete.v1`

Use this when someone asks to delete one workout. It can be brought back for a week.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `workout` | object |  |
| `workout.id` | string |  |
| `workout.date` | string |  |
| `workout.name` | string | What the person called it, or empty. |
| `workout.title` | string | The name, or else its exercises. |
| `workout.note` | string |  |
| `workout.exercises` | list of objects |  |
| `workout.exercises[].id` | string |  |
| `workout.exercises[].name` | string |  |
| `workout.exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `workout.exercises[].sets` | list of objects |  |
| `workout.exercises[].text` | string | Its sets in words, in the person's units. |
| `workout.text` | string |  |
| `message` | string |  |
| `undo` | object | The action that takes this back. |

## Bring back what was deleted

`workouts.restore.v1`

Use this to undo a delete: of a workout, a plan, an exercise, or a workout under way.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The id in the undo of the delete. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
| `undo` | object | The action that takes this back. |

## Add or rename an exercise

`workouts.exercise.save.v1`

Use this to add an exercise to someone's list, or with an id to give one another name.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.exercise.save.v1", { name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | Of the one to rename. |
| `name` (needed) | string |  |
| `kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `exercise` | object |  |
| `exercise.id` | string |  |
| `exercise.name` | string |  |
| `exercise.kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `message` | string |  |
| `undo` | object | The action that takes this back. |

## Delete an exercise

`workouts.exercise.delete.v1`

Use this only when someone asks to delete an exercise and everything written down for it. It can be brought back for a week.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.exercise.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
| `undo` | object | The action that takes this back. |

## Save a workout plan

`workouts.plan.save.v1`

Use this to make a plan of exercises, or with an id to change one. Sets and reps may be left out: then the last time counts. Use only what the person said; do not make up how much they should do.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.plan.save.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | Of the plan to change. |
| `name` | string |  |
| `exercises` | list of objects |  |
| `exercises[].id` | string |  |
| `exercises[].name` | string |  |
| `exercises[].kind` | "weight", "reps", "time", "distance" | Only for a new exercise. |
| `exercises[].sets` | integer |  |
| `exercises[].each` | object | What each set is, without a weight. |
| `exercises[].each.reps` | integer |  |
| `exercises[].each.seconds` | integer |  |
| `exercises[].each.distance` | number |  |
| `exercises[].each.distanceUnit` | "km", "mi", "m" |  |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `plan` | object |  |
| `plan.id` | string |  |
| `plan.name` | string |  |
| `plan.exercises` | list of objects |  |
| `plan.exercises[].id` | string |  |
| `plan.exercises[].name` | string |  |
| `plan.exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `plan.exercises[].sets` | integer |  |
| `plan.exercises[].each` | object | What each set is, without a weight. |
| `plan.exercises[].text` | string |  |
| `plan.text` | string |  |
| `message` | string |  |
| `undo` | object | The action that takes this back. |

## Delete a workout plan

`workouts.plan.delete.v1`

Use this when someone asks to delete a plan. Workouts done with it stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.plan.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
| `undo` | object | The action that takes this back. |

## Put the plans in order

`workouts.plan.order.v1`

Use this to change the order of the plans.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.plan.order.v1", { ids: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `ids` (needed) | list of strings | The ids of all plans in their new order. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `plans` | list of objects |  |
| `plans[].id` | string |  |
| `plans[].name` | string |  |
| `plans[].exercises` | list of objects |  |
| `plans[].exercises[].id` | string |  |
| `plans[].exercises[].name` | string |  |
| `plans[].exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `plans[].exercises[].sets` | integer |  |
| `plans[].exercises[].each` | object | What each set is, without a weight. |
| `plans[].exercises[].text` | string |  |
| `plans[].text` | string |  |

## Begin a workout

`workouts.start.v1`

Use this when someone wants to begin a workout now: from a plan, from one they did before, or empty. They write down the sets in the app.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.start.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `plan` | string | The id or name of a plan. |
| `workout` | string | The id of a workout to do again. |
| `starter` | "full-body", "upper-body", "lower-body", "no-equipment" | One of the plans to begin with; it is added to their own. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `current` | object or null |  |
| `current.id` | string |  |
| `current.rev` | integer |  |
| `current.date` | string |  |
| `current.startedAt` | integer |  |
| `current.name` | string |  |
| `current.note` | string |  |
| `current.rest` | object |  |
| `current.rest.ends` | integer |  |
| `current.rest.seconds` | integer |  |
| `current.items` | list of objects |  |
| `current.items[].key` | string |  |
| `current.items[].ex` | string | The id of the exercise. |
| `current.items[].target` | object |  |
| `current.items[].sets` | list of objects |  |
| `exercises` | list of objects |  |
| `exercises[].id` | string |  |
| `exercises[].name` | string |  |
| `exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `last` | list of objects | The last time each exercise was done. |
| `last[].exercise` | string | Its id. |
| `last[].date` | string |  |
| `last[].sets` | list of objects |  |
| `last[].sets[].weight` | number | In weightUnit. |
| `last[].sets[].weightUnit` | "kg", "lb" |  |
| `last[].sets[].reps` | integer |  |
| `last[].sets[].distance` | number | In distanceUnit. |
| `last[].sets[].distanceUnit` | "km", "mi", "m" |  |
| `last[].sets[].seconds` | integer |  |

## Save the workout under way

`workouts.current.save.v1`

Used by the Workouts view itself while the person writes down their sets. To write down something done, use workouts.log.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.current.save.v1", { current: { id: "<its id>", rev: 1, date: "…", startedAt: 1, name: "Trip", note: "…", items: [] } });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `current` (needed) | object |  |
| `current.id` | string |  |
| `current.rev` | integer |  |
| `current.date` | string |  |
| `current.startedAt` | integer |  |
| `current.name` | string |  |
| `current.note` | string |  |
| `current.rest` | object |  |
| `current.rest.ends` | integer |  |
| `current.rest.seconds` | integer |  |
| `current.items` | list of objects |  |
| `current.items[].key` | string |  |
| `current.items[].ex` | string | The id of the exercise. |
| `current.items[].target` | object |  |
| `current.items[].sets` | list of objects |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `rev` | integer |  |

## Finish the workout under way

`workouts.finish.v1`

Use this when someone says they are done with the workout under way. It joins the others, with the sets that are filled in.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.finish.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `workout` | object |  |
| `workout.id` | string |  |
| `workout.date` | string |  |
| `workout.name` | string | What the person called it, or empty. |
| `workout.title` | string | The name, or else its exercises. |
| `workout.note` | string |  |
| `workout.exercises` | list of objects |  |
| `workout.exercises[].id` | string |  |
| `workout.exercises[].name` | string |  |
| `workout.exercises[].kind` | "weight", "reps", "time", "distance" | weight: weight and reps; reps; time; distance: distance and time. |
| `workout.exercises[].sets` | list of objects |  |
| `workout.exercises[].text` | string | Its sets in words, in the person's units. |
| `workout.text` | string |  |
| `message` | string |  |
| `undo` | object | The action that takes this back. |
| `leftOut` | integer | Sets that were begun but say no reps or time. |

## Discard the workout under way

`workouts.discard.v1`

Use this when someone does not want to keep the workout under way. It can be brought back for a week.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.discard.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
| `undo` | object | The action that takes this back. |

## Change the units or the rest timer

`workouts.setup.set.v1`

Use this when someone wants other units, or a rest timer between sets. What is written down stays as it was typed.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.setup.set.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `weightUnit` | "kg", "lb" |  |
| `distanceUnit` | "km", "mi" |  |
| `restSeconds` | integer | 0 turns it off. 0 to 900. |
| `guess` | boolean | true: the units are worked out and not the person's own words, so the first unit they type takes their place. |
| `weekStart` | 1, 6, 7 | The day their weeks begin on: 1 Monday, 6 Saturday, 7 Sunday. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `weightUnit` | "kg", "lb" |  |
| `distanceUnit` | "km", "mi" |  |
| `restSeconds` | integer |  |
| `decided` | boolean |  |
| `weekStart` | integer | The day their weeks begin on, 1 for Monday to 7 for Sunday. |

## Import workouts from a file

`workouts.import.v1`

Adds the workouts of a CSV file from Strong, Hevy or FitNotes, one that Workouts saved, or any table with a date, an exercise and numbers. Workouts that are already here are not added again. Use this when the person comes from another workout app, after workouts.import.preview.v1. For one workout, use workouts.log.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.import.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. At most 4000000 characters. |
| `dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. |
| `weightUnit` | "kg", "lb" | What weights are in when the file does not say. Left out, the person's own unit. |
| `distanceUnit` | "km", "mi" | What distances are in when the file does not say. Left out, the person's own unit. |
| `name` | string | The file's name, to show the person. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `added` | integer |  |
| `alreadyHere` | integer |  |
| `leftOut` | integer |  |
| `message` | string |  |
| `undo` | object |  |

## Take back imported workouts

`workouts.import.undo.v1`

Removes the workouts one import added, and the exercises it brought that nothing else uses. Workouts the person changed since then stay. Use this when an import was a mistake.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.import.undo.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The import's id, from workouts.import.v1 or workouts.import.last.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer |  |
| `message` | string |  |

## Bring back a kept copy

`workouts.copy.restore.v1`

Use this when someone wants back what a kept copy holds. It adds what is not there yet and changes nothing else, and the copy stays. For something the person deleted, use workouts.restore.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("workouts.copy.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | From workouts.copy.list.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `added` | integer |  |
| `message` | string |  |

## Delete a kept copy

`workouts.copy.delete.v1`

Use this only when someone asks to delete a kept copy. What Mini could not read in it is then gone for good; workouts, plans or exercises in the app stay.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("workouts.copy.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | From workouts.copy.list.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
