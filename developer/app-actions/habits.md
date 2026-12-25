# Habits: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Keep a few things you want to do regularly, tick them when they are done, and see how it is going. Let one tick itself when you review in Flashcards or finish a focus block. Keep one together with people in your workspace, and cheer them on, say in a line how it went or find a time to do it together. Its id is `dev.mini.habits`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [See today's habits](#see-todays-habits) | Use this when someone asks what is left to do today or how today is going. | Reads |
| [List habits](#list-habits) | Use this when someone asks about all their habits or how they are going: how often each one is due, its run of days or weeks, and how the last 30 days went. | Reads |
| [See a habit's past weeks](#see-a-habits-past-weeks) | Use this when someone asks how one habit went over time. | Reads |
| [List deleted habits](#list-deleted-habits) | Lists the habits deleted in the last 30 days, which habits.restore.v1 can still bring back. | Reads |
| [Export the habits](#export-the-habits) | Returns every habit with all its days as a CSV file, one row for each day and one column for each habit, which habits.import.v1 reads back exactly. | Reads |
| [Check a file of habits before importing](#check-a-file-of-habits-before-importing) | Says what importing a CSV file from Habits, Loop Habit Tracker or another tracker would add, and what is left out and why. | Reads |
| [See the last import](#see-the-last-import) | The last file that was imported and can still be taken back, when there is one. | Reads |
| [Name habits for a link](#name-habits-for-a-link) | For links between items of different apps: what the habits with these keys are called and how often they are, or which habits a few words find. | Reads |
| [Add a habit](#add-a-habit) | Use this when someone wants to start keeping a habit. | Changes |
| [Change a habit](#change-a-habit) | Use this to rename a habit, change how often it is due, pause it now or from a later day and start it again, or stop tracking it. | Changes |
| [Mark a habit done](#mark-a-habit-done) | Use this when someone did a habit today or on an earlier day, or to correct a tick. | Changes |
| [Skip a habit for a day](#skip-a-habit-for-a-day) | Use this when a day should not count, such as a rest day, being ill or travelling. | Changes |
| [Change the order of habits](#change-the-order-of-habits) | Puts the habits in the order given. | Changes |
| [Bring back a deleted habit](#bring-back-a-deleted-habit) | Brings back a habit deleted in the last 30 days, with its history, by the id habits.delete.v1 or habits.deleted.v1 answered. | Changes |
| [Turn the evening reminder for habits on or off](#turn-the-evening-reminder-for-habits-on-or-off) | Turns Habits' own evening reminder on or off, and sets its time. | Changes |
| [Tick what was done in other apps](#tick-what-was-done-in-other-apps) | Ticks the habits the person lets tick themselves, for what they reviewed in Flashcards or finished in Focus in the last 7 days and was not counted yet. | Changes |
| [Import habits](#import-habits) | Adds the habits and days of a CSV file. | Changes |
| [Take back an import](#take-back-an-import) | Removes the habits and days one import added. | Changes |
| [Delete a habit](#delete-a-habit) | Use this only when someone asks to delete a habit and its history. | Deletes |

## See today's habits

`habits.today.v1`

Use this when someone asks what is left to do today or how today is going. The habits due today with what is done, partly done or skipped, and the ones not due today.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("habits.today.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `date` | string |  |
| `done` | integer |  |
| `total` | integer | Due today and not skipped. |
| `skipped` | integer |  |
| `text` | string |  |
| `habits` | list of objects | Due today. |
| `habits[].id` | string |  |
| `habits[].name` | string |  |
| `habits[].every` | "day", "days", "week" |  |
| `habits[].days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `habits[].times` | integer |  |
| `habits[].amount` | integer |  |
| `habits[].unit` | string |  |
| `habits[].from` | string |  |
| `habits[].howOften` | string | How often, in words. |
| `habits[].ticksWith` | object | The app it ticks itself with, and in words when. |
| `habits[].ticksWith.app` | "flashcards", "focus" |  |
| `habits[].ticksWith.name` | string |  |
| `habits[].ticksWith.text` | string |  |
| `habits[].pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `habits[].nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `habits[].nextPause.from` | string |  |
| `habits[].nextPause.until` | string |  |
| `habits[].status` | "active", "paused", "stopped", "later" |  |
| `habits[].today` | object |  |
| `habits[].today.due` | boolean |  |
| `habits[].today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habits[].today.amount` | integer |  |
| `habits[].week` | object |  |
| `habits[].week.done` | integer |  |
| `habits[].week.of` | integer |  |
| `habits[].run` | object |  |
| `habits[].run.count` | integer |  |
| `habits[].run.unit` | "days", "times", "weeks" |  |
| `habits[].run.text` | string |  |
| `habits[].last30` | object |  |
| `habits[].last30.done` | integer |  |
| `habits[].last30.of` | integer |  |
| `habits[].last30.text` | string |  |
| `habits[].recent` | list of objects | The last 7 days, today last. |
| `habits[].recent[].date` | string |  |
| `habits[].recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habits[].recent[].amount` | integer |  |
| `habits[].note` | string | Where it stands today, in one line. |
| `notToday` | list of objects | Not due today, paused, or starting later. |
| `notToday[].id` | string |  |
| `notToday[].name` | string |  |
| `notToday[].every` | "day", "days", "week" |  |
| `notToday[].days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `notToday[].times` | integer |  |
| `notToday[].amount` | integer |  |
| `notToday[].unit` | string |  |
| `notToday[].from` | string |  |
| `notToday[].howOften` | string | How often, in words. |
| `notToday[].ticksWith` | object | The app it ticks itself with, and in words when. |
| `notToday[].ticksWith.app` | "flashcards", "focus" |  |
| `notToday[].ticksWith.name` | string |  |
| `notToday[].ticksWith.text` | string |  |
| `notToday[].pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `notToday[].nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `notToday[].nextPause.from` | string |  |
| `notToday[].nextPause.until` | string |  |
| `notToday[].status` | "active", "paused", "stopped", "later" |  |
| `notToday[].today` | object |  |
| `notToday[].today.due` | boolean |  |
| `notToday[].today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `notToday[].today.amount` | integer |  |
| `notToday[].week` | object |  |
| `notToday[].week.done` | integer |  |
| `notToday[].week.of` | integer |  |
| `notToday[].run` | object |  |
| `notToday[].run.count` | integer |  |
| `notToday[].run.unit` | "days", "times", "weeks" |  |
| `notToday[].run.text` | string |  |
| `notToday[].last30` | object |  |
| `notToday[].last30.done` | integer |  |
| `notToday[].last30.of` | integer |  |
| `notToday[].last30.text` | string |  |
| `notToday[].recent` | list of objects | The last 7 days, today last. |
| `notToday[].recent[].date` | string |  |
| `notToday[].recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `notToday[].recent[].amount` | integer |  |
| `notToday[].note` | string | Where it stands today, in one line. |

## List habits

`habits.list.v1`

Use this when someone asks about all their habits or how they are going: how often each one is due, its run of days or weeks, and how the last 30 days went. Stopped habits come apart.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("habits.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `date` | string |  |
| `habits` | list of objects |  |
| `habits[].id` | string |  |
| `habits[].name` | string |  |
| `habits[].every` | "day", "days", "week" |  |
| `habits[].days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `habits[].times` | integer |  |
| `habits[].amount` | integer |  |
| `habits[].unit` | string |  |
| `habits[].from` | string |  |
| `habits[].howOften` | string | How often, in words. |
| `habits[].ticksWith` | object | The app it ticks itself with, and in words when. |
| `habits[].ticksWith.app` | "flashcards", "focus" |  |
| `habits[].ticksWith.name` | string |  |
| `habits[].ticksWith.text` | string |  |
| `habits[].pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `habits[].nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `habits[].nextPause.from` | string |  |
| `habits[].nextPause.until` | string |  |
| `habits[].status` | "active", "paused", "stopped", "later" |  |
| `habits[].today` | object |  |
| `habits[].today.due` | boolean |  |
| `habits[].today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habits[].today.amount` | integer |  |
| `habits[].week` | object |  |
| `habits[].week.done` | integer |  |
| `habits[].week.of` | integer |  |
| `habits[].run` | object |  |
| `habits[].run.count` | integer |  |
| `habits[].run.unit` | "days", "times", "weeks" |  |
| `habits[].run.text` | string |  |
| `habits[].last30` | object |  |
| `habits[].last30.done` | integer |  |
| `habits[].last30.of` | integer |  |
| `habits[].last30.text` | string |  |
| `habits[].recent` | list of objects | The last 7 days, today last. |
| `habits[].recent[].date` | string |  |
| `habits[].recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habits[].recent[].amount` | integer |  |
| `habits[].note` | string | Where it stands today, in one line. |
| `deleted` | integer | How many deleted habits can still be brought back. |
| `stopped` | list of objects |  |
| `stopped[].id` | string |  |
| `stopped[].name` | string |  |
| `stopped[].every` | "day", "days", "week" |  |
| `stopped[].days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `stopped[].times` | integer |  |
| `stopped[].amount` | integer |  |
| `stopped[].unit` | string |  |
| `stopped[].from` | string |  |
| `stopped[].howOften` | string | How often, in words. |
| `stopped[].ticksWith` | object | The app it ticks itself with, and in words when. |
| `stopped[].ticksWith.app` | "flashcards", "focus" |  |
| `stopped[].ticksWith.name` | string |  |
| `stopped[].ticksWith.text` | string |  |
| `stopped[].pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `stopped[].nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `stopped[].nextPause.from` | string |  |
| `stopped[].nextPause.until` | string |  |
| `stopped[].status` | "active", "paused", "stopped", "later" |  |
| `stopped[].today` | object |  |
| `stopped[].today.due` | boolean |  |
| `stopped[].today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `stopped[].today.amount` | integer |  |
| `stopped[].week` | object |  |
| `stopped[].week.done` | integer |  |
| `stopped[].week.of` | integer |  |
| `stopped[].run` | object |  |
| `stopped[].run.count` | integer |  |
| `stopped[].run.unit` | "days", "times", "weeks" |  |
| `stopped[].run.text` | string |  |
| `stopped[].last30` | object |  |
| `stopped[].last30.done` | integer |  |
| `stopped[].last30.of` | integer |  |
| `stopped[].last30.text` | string |  |
| `stopped[].recent` | list of objects | The last 7 days, today last. |
| `stopped[].recent[].date` | string |  |
| `stopped[].recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `stopped[].recent[].amount` | integer |  |
| `stopped[].note` | string | Where it stands today, in one line. |

## See a habit's past weeks

`habits.history.v1`

Use this when someone asks how one habit went over time. Every day of the last weeks, with the best run so far.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("habits.history.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The habit's id, from habits.list.v1. Give this or name. |
| `name` | string | The habit's name, or a part of it that fits only one. At most 200 characters. |
| `weeks` | integer | How many weeks back, this week included: 13 when left out. 1 to 530. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `habit` | object |  |
| `habit.id` | string |  |
| `habit.name` | string |  |
| `habit.every` | "day", "days", "week" |  |
| `habit.days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `habit.times` | integer |  |
| `habit.amount` | integer |  |
| `habit.unit` | string |  |
| `habit.from` | string |  |
| `habit.howOften` | string | How often, in words. |
| `habit.ticksWith` | object | The app it ticks itself with, and in words when. |
| `habit.ticksWith.app` | "flashcards", "focus" |  |
| `habit.ticksWith.name` | string |  |
| `habit.ticksWith.text` | string |  |
| `habit.pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `habit.nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `habit.nextPause.from` | string |  |
| `habit.nextPause.until` | string |  |
| `habit.status` | "active", "paused", "stopped", "later" |  |
| `habit.today` | object |  |
| `habit.today.due` | boolean |  |
| `habit.today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.today.amount` | integer |  |
| `habit.week` | object |  |
| `habit.week.done` | integer |  |
| `habit.week.of` | integer |  |
| `habit.run` | object |  |
| `habit.run.count` | integer |  |
| `habit.run.unit` | "days", "times", "weeks" |  |
| `habit.run.text` | string |  |
| `habit.last30` | object |  |
| `habit.last30.done` | integer |  |
| `habit.last30.of` | integer |  |
| `habit.last30.text` | string |  |
| `habit.recent` | list of objects | The last 7 days, today last. |
| `habit.recent[].date` | string |  |
| `habit.recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.recent[].amount` | integer |  |
| `habit.note` | string | Where it stands today, in one line. |
| `best` | object |  |
| `best.count` | integer |  |
| `best.unit` | "days", "times", "weeks" |  |
| `best.text` | string |  |
| `from` | string |  |
| `to` | string |  |
| `days` | list of objects | Oldest first. |
| `days[].date` | string |  |
| `days[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `days[].amount` | integer |  |
| `more` | boolean | There is more before these weeks. |
| `text` | string |  |

## List deleted habits

`habits.deleted.v1`

Lists the habits deleted in the last 30 days, which habits.restore.v1 can still bring back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("habits.deleted.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `habits` | list of objects |  |
| `habits[].id` | string |  |
| `habits[].name` | string |  |
| `habits[].when` | string | Like “Deleted on Monday 2 November”. |

## Export the habits

`habits.export.v1`

Returns every habit with all its days as a CSV file, one row for each day and one column for each habit, which habits.import.v1 reads back exactly. Saves nothing by itself.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("habits.export.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string | A name for the file. |
| `csv` | string |  |
| `habits` | integer |  |

## Check a file of habits before importing

`habits.import.preview.v1`

Says what importing a CSV file from Habits, Loop Habit Tracker or another tracker would add, and what is left out and why. Changes nothing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("habits.import.preview.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. For Loop Habit Tracker: its Checkmarks.csv. At most 1000000 characters. |
| `habits` | string | For Loop Habit Tracker: the content of its Habits.csv, which says how often. At most 200000 characters. |
| `loop` | boolean | True when text is Loop Habit Tracker's Checkmarks.csv, where 2 is a tick and 1 is not. |
| `dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. |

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
| `made` | integer | New habits. |
| `days` | integer | Days that would be marked. |
| `dayFirst` | boolean |  |
| `dayExample` | object | A date that fits both ways, and how it was read. |
| `dayExample.text` | string |  |
| `dayExample.date` | string |  |

## See the last import

`habits.import.last.v1`

The last file that was imported and can still be taken back, when there is one.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("habits.import.last.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object |  |
| `last.id` | string |  |
| `last.name` | string |  |
| `last.what` | string |  |
| `last.at` | integer |  |

## Name habits for a link

`habits.linked.items.v1`

For links between items of different apps: what the habits with these keys are called and how often they are, or which habits a few words find. Those that people keep together in a team workspace or project are named to the person alone. Never how it goes, or who keeps one. Only Mini's own linking asks this. To find out more, use habits.list.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("habits.linked.items.v1", {});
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

## Add a habit

`habits.add.v1`

Use this when someone wants to start keeping a habit. Only the name is needed: it is due every day from today unless you say otherwise.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("habits.add.v1", { name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | What to do, such as Read or Walk. At most 60 characters. |
| `every` | "day", "days", "week" | day: every day. days: on the weekdays in days. week: a number of times a week, on any days. Left out, it follows from days or times. |
| `days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" | The weekdays it is due on. |
| `times` | integer | How many times a week. 1 to 7. |
| `amount` | integer | How many make a day done, such as 8 for 8 glasses. 1 for a habit that is just ticked. 1 to 999. |
| `unit` | string | What the amount counts, such as glasses or minutes. At most 20 characters. |
| `from` | string | The first day it is due, as YYYY-MM-DD. |
| `ticksWith` | object | Lets the habit tick itself: with flashcards on a day the person answers cards in Flashcards, with focus on a day they finish a focus block. An amount above 1 counts the answers, or the minutes focused. none: only the person ticks it. |
| `ticksWith.app` | "flashcards", "focus", "none" |  |
| `ticksWith.name` | string | Only decks, or focus blocks, with this in their name. At most 60 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |
| `habit` | object |  |
| `habit.id` | string |  |
| `habit.name` | string |  |
| `habit.every` | "day", "days", "week" |  |
| `habit.days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `habit.times` | integer |  |
| `habit.amount` | integer |  |
| `habit.unit` | string |  |
| `habit.from` | string |  |
| `habit.howOften` | string | How often, in words. |
| `habit.ticksWith` | object | The app it ticks itself with, and in words when. |
| `habit.ticksWith.app` | "flashcards", "focus" |  |
| `habit.ticksWith.name` | string |  |
| `habit.ticksWith.text` | string |  |
| `habit.pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `habit.nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `habit.nextPause.from` | string |  |
| `habit.nextPause.until` | string |  |
| `habit.status` | "active", "paused", "stopped", "later" |  |
| `habit.today` | object |  |
| `habit.today.due` | boolean |  |
| `habit.today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.today.amount` | integer |  |
| `habit.week` | object |  |
| `habit.week.done` | integer |  |
| `habit.week.of` | integer |  |
| `habit.run` | object |  |
| `habit.run.count` | integer |  |
| `habit.run.unit` | "days", "times", "weeks" |  |
| `habit.run.text` | string |  |
| `habit.last30` | object |  |
| `habit.last30.done` | integer |  |
| `habit.last30.of` | integer |  |
| `habit.last30.text` | string |  |
| `habit.recent` | list of objects | The last 7 days, today last. |
| `habit.recent[].date` | string |  |
| `habit.recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.recent[].amount` | integer |  |
| `habit.note` | string | Where it stands today, in one line. |

## Change a habit

`habits.update.v1`

Use this to rename a habit, change how often it is due, pause it now or from a later day and start it again, or stop tracking it. Only what you give changes. A new rule holds from today; earlier days keep the one they had.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("habits.update.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The habit's id, from habits.list.v1. Give this or name. |
| `habit` | string | The habit's name now, or a part of it that fits only one. At most 200 characters. |
| `name` | string | A new name. At most 60 characters. |
| `every` | "day", "days", "week" | day: every day. days: on the weekdays in days. week: a number of times a week, on any days. Left out, it follows from days or times. |
| `days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" | The weekdays it is due on. |
| `times` | integer | How many times a week. 1 to 7. |
| `amount` | integer | How many make a day done, such as 8 for 8 glasses. 1 for a habit that is just ticked. 1 to 999. |
| `unit` | string | What the amount counts, such as glasses or minutes. At most 20 characters. |
| `from` | string | The first day it is due, as YYYY-MM-DD. |
| `ticksWith` | object | Lets the habit tick itself: with flashcards on a day the person answers cards in Flashcards, with focus on a day they finish a focus block. An amount above 1 counts the answers, or the minutes focused. none: only the person ticks it. |
| `ticksWith.app` | "flashcards", "focus", "none" |  |
| `ticksWith.name` | string | Only decks, or focus blocks, with this in their name. At most 60 characters. |
| `paused` | boolean | true pauses it until it is started again; false starts it again, or calls off a pause that has not begun. A pause never ends a run. |
| `pausedUntil` | string | Pauses it up to this day, the first one it counts again, as YYYY-MM-DD. |
| `pausedFrom` | string or null | The first day off, for a pause that starts later, as YYYY-MM-DD. With pausedUntil when it has an end. Left out, a pause starts today. null calls off a pause that has not begun. |
| `stopped` | boolean | true stops tracking it and keeps its history; false takes it up again. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |
| `expected.name` | string |  |
| `expected.from` | integer |  |
| `expected.plan` | list |  |
| `expected.ticksWith` | list |  |
| `expected.stopped` | boolean |  |
| `expected.pauses` | list |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `habit` | object |  |
| `habit.id` | string |  |
| `habit.name` | string |  |
| `habit.every` | "day", "days", "week" |  |
| `habit.days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `habit.times` | integer |  |
| `habit.amount` | integer |  |
| `habit.unit` | string |  |
| `habit.from` | string |  |
| `habit.howOften` | string | How often, in words. |
| `habit.ticksWith` | object | The app it ticks itself with, and in words when. |
| `habit.ticksWith.app` | "flashcards", "focus" |  |
| `habit.ticksWith.name` | string |  |
| `habit.ticksWith.text` | string |  |
| `habit.pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `habit.nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `habit.nextPause.from` | string |  |
| `habit.nextPause.until` | string |  |
| `habit.status` | "active", "paused", "stopped", "later" |  |
| `habit.today` | object |  |
| `habit.today.due` | boolean |  |
| `habit.today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.today.amount` | integer |  |
| `habit.week` | object |  |
| `habit.week.done` | integer |  |
| `habit.week.of` | integer |  |
| `habit.run` | object |  |
| `habit.run.count` | integer |  |
| `habit.run.unit` | "days", "times", "weeks" |  |
| `habit.run.text` | string |  |
| `habit.last30` | object |  |
| `habit.last30.done` | integer |  |
| `habit.last30.of` | integer |  |
| `habit.last30.text` | string |  |
| `habit.recent` | list of objects | The last 7 days, today last. |
| `habit.recent[].date` | string |  |
| `habit.recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.recent[].amount` | integer |  |
| `habit.note` | string | Where it stands today, in one line. |
| `undo` | object or null | How to take this change back: one of Habits' own actions and its input. Null when it was so already. |

## Mark a habit done

`habits.tick.v1`

Use this when someone did a habit today or on an earlier day, or to correct a tick. With only the habit it marks today done, or adds one to a habit that counts an amount.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("habits.tick.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The habit's id, from habits.list.v1. Give this or name. |
| `name` | string | The habit's name, or a part of it that fits only one. At most 200 characters. |
| `date` | string | The day it was done, as YYYY-MM-DD: today when left out, never a day to come. |
| `done` | boolean | true marks the whole day done; false takes the tick or the whole amount away. |
| `amount` | integer | How many were done that day in all, for a habit that counts an amount. 0 to 9999. |
| `add` | integer | How many more were done; below 0 takes some away. -9999 to 9999. |
| `skip` | boolean | With add: skip the day again as well, unless it is done. For taking back a tick on a skipped day. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `habit` | object |  |
| `habit.id` | string |  |
| `habit.name` | string |  |
| `habit.every` | "day", "days", "week" |  |
| `habit.days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `habit.times` | integer |  |
| `habit.amount` | integer |  |
| `habit.unit` | string |  |
| `habit.from` | string |  |
| `habit.howOften` | string | How often, in words. |
| `habit.ticksWith` | object | The app it ticks itself with, and in words when. |
| `habit.ticksWith.app` | "flashcards", "focus" |  |
| `habit.ticksWith.name` | string |  |
| `habit.ticksWith.text` | string |  |
| `habit.pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `habit.nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `habit.nextPause.from` | string |  |
| `habit.nextPause.until` | string |  |
| `habit.status` | "active", "paused", "stopped", "later" |  |
| `habit.today` | object |  |
| `habit.today.due` | boolean |  |
| `habit.today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.today.amount` | integer |  |
| `habit.week` | object |  |
| `habit.week.done` | integer |  |
| `habit.week.of` | integer |  |
| `habit.run` | object |  |
| `habit.run.count` | integer |  |
| `habit.run.unit` | "days", "times", "weeks" |  |
| `habit.run.text` | string |  |
| `habit.last30` | object |  |
| `habit.last30.done` | integer |  |
| `habit.last30.of` | integer |  |
| `habit.last30.text` | string |  |
| `habit.recent` | list of objects | The last 7 days, today last. |
| `habit.recent[].date` | string |  |
| `habit.recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.recent[].amount` | integer |  |
| `habit.note` | string | Where it stands today, in one line. |
| `undo` | object or null | How to take this change back: one of Habits' own actions and its input. Null when it was so already. |

## Skip a habit for a day

`habits.skip.v1`

Use this when a day should not count, such as a rest day, being ill or travelling. The run stays as it is. For longer, pause the habit with habits.update.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("habits.skip.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The habit's id, from habits.list.v1. Give this or name. |
| `name` | string | The habit's name, or a part of it that fits only one. At most 200 characters. |
| `date` | string | The day to skip, as YYYY-MM-DD: today when left out, never a day to come. |
| `skip` | boolean | false takes the skip back. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `habit` | object |  |
| `habit.id` | string |  |
| `habit.name` | string |  |
| `habit.every` | "day", "days", "week" |  |
| `habit.days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `habit.times` | integer |  |
| `habit.amount` | integer |  |
| `habit.unit` | string |  |
| `habit.from` | string |  |
| `habit.howOften` | string | How often, in words. |
| `habit.ticksWith` | object | The app it ticks itself with, and in words when. |
| `habit.ticksWith.app` | "flashcards", "focus" |  |
| `habit.ticksWith.name` | string |  |
| `habit.ticksWith.text` | string |  |
| `habit.pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `habit.nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `habit.nextPause.from` | string |  |
| `habit.nextPause.until` | string |  |
| `habit.status` | "active", "paused", "stopped", "later" |  |
| `habit.today` | object |  |
| `habit.today.due` | boolean |  |
| `habit.today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.today.amount` | integer |  |
| `habit.week` | object |  |
| `habit.week.done` | integer |  |
| `habit.week.of` | integer |  |
| `habit.run` | object |  |
| `habit.run.count` | integer |  |
| `habit.run.unit` | "days", "times", "weeks" |  |
| `habit.run.text` | string |  |
| `habit.last30` | object |  |
| `habit.last30.done` | integer |  |
| `habit.last30.of` | integer |  |
| `habit.last30.text` | string |  |
| `habit.recent` | list of objects | The last 7 days, today last. |
| `habit.recent[].date` | string |  |
| `habit.recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.recent[].amount` | integer |  |
| `habit.note` | string | Where it stands today, in one line. |
| `undo` | object or null | How to take this change back: one of Habits' own actions and its input. Null when it was so already. |

## Change the order of habits

`habits.order.v1`

Puts the habits in the order given. Any that are left out keep their order after them.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("habits.order.v1", { ids: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `ids` (needed) | list of strings | Habit ids, first one first. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ids` | list of strings |  |
| `undo` | object or null | How to take this change back: one of Habits' own actions and its input. Null when nothing changed. |

## Bring back a deleted habit

`habits.restore.v1`

Brings back a habit deleted in the last 30 days, with its history, by the id habits.delete.v1 or habits.deleted.v1 answered.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("habits.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The id of the deleted habit. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `habit` | object |  |
| `habit.id` | string |  |
| `habit.name` | string |  |
| `habit.every` | "day", "days", "week" |  |
| `habit.days` | list of "mon", "tue", "wed", "thu", "fri", "sat", "sun" |  |
| `habit.times` | integer |  |
| `habit.amount` | integer |  |
| `habit.unit` | string |  |
| `habit.from` | string |  |
| `habit.howOften` | string | How often, in words. |
| `habit.ticksWith` | object | The app it ticks itself with, and in words when. |
| `habit.ticksWith.app` | "flashcards", "focus" |  |
| `habit.ticksWith.name` | string |  |
| `habit.ticksWith.text` | string |  |
| `habit.pausedUntil` | string | The first day it counts again, as YYYY-MM-DD, for a pause that has an end. |
| `habit.nextPause` | object | A pause that begins on a later day, and the first day it counts again. |
| `habit.nextPause.from` | string |  |
| `habit.nextPause.until` | string |  |
| `habit.status` | "active", "paused", "stopped", "later" |  |
| `habit.today` | object |  |
| `habit.today.due` | boolean |  |
| `habit.today.state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.today.amount` | integer |  |
| `habit.week` | object |  |
| `habit.week.done` | integer |  |
| `habit.week.of` | integer |  |
| `habit.run` | object |  |
| `habit.run.count` | integer |  |
| `habit.run.unit` | "days", "times", "weeks" |  |
| `habit.run.text` | string |  |
| `habit.last30` | object |  |
| `habit.last30.done` | integer |  |
| `habit.last30.of` | integer |  |
| `habit.last30.text` | string |  |
| `habit.recent` | list of objects | The last 7 days, today last. |
| `habit.recent[].date` | string |  |
| `habit.recent[].state` | "done", "partly", "open", "notdone", "skipped", "paused", "off", "unread" |  |
| `habit.recent[].amount` | integer |  |
| `habit.note` | string | Where it stands today, in one line. |
| `undo` | object | How to take this back: run this action with this input. |

## Turn the evening reminder for habits on or off

`habits.reminder.set.v1`

Turns Habits' own evening reminder on or off, and sets its time. It says how many habits are left today. Use this when the person asks to be told about their habits each evening. For one reminder at a time they name, use platform.reminder.set.v1. Works only while Mini is open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("habits.reminder.set.v1", { on: true });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `on` (needed) | boolean | true turns the reminder on, false turns it off. |
| `time` | string | When it comes, on a 24-hour clock, like 20:00. Leave it out to keep the time as it is. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `on` | boolean |  |
| `time` | string | The time it is set to, like 20:00, also while it is off. |
| `message` | string |  |
| `undo` | object or null | How to take this change back: one of Habits' own actions and its input, with what it does. Null when it was so already. |

## Tick what was done in other apps

`habits.follow.v1`

Ticks the habits the person lets tick themselves, for what they reviewed in Flashcards or finished in Focus in the last 7 days and was not counted yet. Habits runs it when it is opened and before the evening reminder.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("habits.follow.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ticked` | list of objects |  |
| `ticked[].id` | string |  |
| `ticked[].name` | string |  |
| `ticked[].app` | "flashcards", "focus" |  |
| `ticked[].date` | string |  |
| `ticked[].was` | integer |  |
| `ticked[].amount` | integer |  |
| `ticked[].of` | integer |  |
| `ticked[].unit` | string |  |

## Import habits

`habits.import.v1`

Adds the habits and days of a CSV file. A habit that is already here only gets days on which it has nothing yet. Check it first with habits.import.preview.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("habits.import.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. For Loop Habit Tracker: its Checkmarks.csv. At most 1000000 characters. |
| `habits` | string | For Loop Habit Tracker: the content of its Habits.csv, which says how often. At most 200000 characters. |
| `loop` | boolean | True when text is Loop Habit Tracker's Checkmarks.csv, where 2 is a tick and 1 is not. |
| `dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. |
| `name` | string | The file's name, to show the person. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `added` | integer | New habits. |
| `days` | integer | Days marked. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Habits's own actions and its input, with what it does. Mini's bar offers it on the person's press. |

## Take back an import

`habits.import.undo.v1`

Removes the habits and days one import added. What the person changed since then stays.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("habits.import.undo.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The import's id, from habits.import.v1 or habits.import.last.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer | Habits removed. |
| `message` | string |  |

## Delete a habit

`habits.delete.v1`

Use this only when someone asks to delete a habit and its history. It can be brought back with habits.restore.v1 for 30 days. To keep the history, stop it with habits.update.v1 instead.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("habits.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The habit's id, from habits.list.v1. Give this or name. |
| `name` | string | The habit's name, or a part of it that fits only one. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |
| `id` | string |  |
| `name` | string |  |
