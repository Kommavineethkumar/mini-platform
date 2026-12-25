# Chores: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Remembers when you last did the things that come round again, and says what is due. In a team, share chores and take turns. Its id is `dev.mini.chores`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List chores](#list-chores) | Lists the person's repeating chores: how often each is done, when it was last done and when it is next due. | Reads |
| [See the shared chores](#see-the-shared-chores) | Lists the chores the team in front shares: when each is due, whose turn it is, who did it last and who is away. | Reads |
| [See when a chore was last done](#see-when-a-chore-was-last-done) | Says when one chore was last done, when it is next due, and the dates before with their notes. | Reads |
| [List deleted chores](#list-deleted-chores) | Lists the chores that were deleted and can still be brought back. | Reads |
| [Name chores for a link](#name-chores-for-a-link) | For links between items of different apps: what the chores with these keys are called, or which chores a few words find: the person's own, and the ones the team in front shares. | Reads |
| [Export the chores](#export-the-chores) | Returns every chore as a file: csv for a spreadsheet, with every day it was done, which chores.import.v1 reads back exactly, or ics for a calendar, with each chore once on the day it is due next. | Reads |
| [Check a list of chores before importing](#check-a-list-of-chores-before-importing) | Says what importing a CSV file would add, which chores are already here and which rows are left out and why. | Reads |
| [See the last import](#see-the-last-import) | The last file that was imported and can still be taken back, when there is one. | Reads |
| [Record a chore as done](#record-a-chore-as-done) | Records that a chore was done, today or on a day before, with an optional note such as what was used or who did it. | Changes |
| [Add a chore](#add-a-chore) | Adds something that needs doing every so often, like changing a filter every 3 months. | Changes |
| [Add several chores](#add-several-chores) | Adds up to 50 chores at once. | Changes |
| [Change a chore](#change-a-chore) | Changes a chore's name, how often it is done, its place, notes or months, or pauses it and brings it back. | Changes |
| [Put a chore off](#put-a-chore-off) | Moves when a chore is next due without marking it done. | Changes |
| [Correct a date in a chore's history](#correct-a-date-in-a-chores-history) | Changes the day or the note of one time a chore was done. | Changes |
| [Take a date out of a chore's history](#take-a-date-out-of-a-chores-history) | Removes one time a chore was marked done, for one that was marked by mistake. | Changes |
| [Bring back a deleted chore](#bring-back-a-deleted-chore) | Brings back a chore deleted in the last 30 days, with its history as it was. | Changes |
| [Import a list of chores](#import-a-list-of-chores) | Adds the chores of a CSV file that Chores made, or of any list with a name and how often, and when it was last done and where when it has them. | Changes |
| [Take back an import](#take-back-an-import) | Removes the chores one import added. | Changes |
| [Turn the morning reminder for chores on or off](#turn-the-morning-reminder-for-chores-on-or-off) | Turns Chores' own morning reminder on or off, and sets its time. | Changes |
| [Change a shared chore](#change-a-shared-chore) | Changes a chore the team shares, for the person: mark it done, put it off, say they are doing it now, ask for help or offer it, pass their turn on, take turns, leave a note, or say which days they are away. | Sends |
| [Add a shared chore](#add-a-shared-chore) | Adds a chore to the list that the team in front shares, like “take out the bins” every week. | Sends |
| [Delete a chore](#delete-a-chore) | Deletes a chore with its history. | Deletes |

**It answers `dates.items`**: its dates, which Schedule shows ([how](../dates-items.md)).

## List chores

`chores.list.v1`

Lists the person's repeating chores: how often each is done, when it was last done and when it is next due. Use this when they ask what is due, what needs doing at home or what comes next. Due ones come first.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("chores.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `filter` | "due", "soon", "all" | “due” for what is due now, “soon” for due and soon, “all” (the default) for everything. |
| `place` | string | Only this place, like Kitchen. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `summary` | string | The whole list in one line, like “2 due, 1 soon”. |
| `due` | integer |  |
| `soon` | integer |  |
| `chores` | list of objects |  |
| `chores[].id` | string |  |
| `chores[].name` | string |  |
| `chores[].every` | integer |  |
| `chores[].unit` | "day", "week", "month", "year" |  |
| `chores[].rhythm` | string | How often, like “every 3 months”. |
| `chores[].place` | string |  |
| `chores[].notes` | string |  |
| `chores[].months` | list of integers |  |
| `chores[].season` | string | The months it is done in, like “April to October”. |
| `chores[].status` | "due", "soon", "later", "paused" |  |
| `chores[].when` | string | In words, like “due 3 days ago”, “not done yet” or “put off to 12 Jan”. |
| `chores[].due` | string | The day it is next due, YYYY-MM-DD. |
| `chores[].lastDone` | string | The day it was last done, YYYY-MM-DD. |
| `chores[].last` | string | In words, like “last done 2 Nov”. |
| `chores[].doneToday` | boolean |  |
| `chores[].putOff` | boolean |  |
| `chores[].times` | integer |  |
| `chores[].usually` | string | How often it really gets done, like “every 4 months”. |
| `places` | list of strings |  |
| `deleted` | integer | How many deleted chores can still be brought back. |

## See the shared chores

`chores.team.v1`

Lists the chores the team in front shares: when each is due, whose turn it is, who did it last and who is away. Use this when the person asks whose turn it is, what is due for the team or who did something last. It is read from the copy on this computer, so give the day in “readOn” when it is not today. To change one, use “chores.team.change.v1”. The person's own chores are in “chores.list.v1”.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("chores.team.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `summary` | string | The answer in a sentence or two. |
| `place` | string | The workspace or project that shares them. |
| `readOn` | string | The day the list was last read on this computer, YYYY-MM-DD. |
| `chores` | list of objects |  |
| `chores[].key` | string |  |
| `chores[].name` | string |  |
| `chores[].status` | "due", "soon", "later", "paused" |  |
| `chores[].pausedBy` | string | Who paused it, “You” for the person. It is due for nobody until someone turns it on again. |
| `chores[].when` | string | In words, like “due 3 days ago”. |
| `chores[].howOften` | string | Like “every week”. |
| `chores[].due` | string | The day it is next due, YYYY-MM-DD. |
| `chores[].lastDone` | string | YYYY-MM-DD. |
| `chores[].lastDoneBy` | list of strings | “You” for the person. |
| `chores[].turn` | string | Whose turn it is, “You” for the person. Missing when nobody takes turns on it or all of them are away. |
| `chores[].onItNow` | string | Who has begun with it today, “You” for the person, so nobody else needs to. |
| `chores[].asksForHand` | object | Whoever has the turn asks someone else to do it this time, and nobody has offered yet. |
| `chores[].asksForHand.name` | string |  |
| `chores[].asksForHand.note` | string | Their own words with it. |
| `chores[].doneFor` | string | Who asked, when “turn” does it for them this time. |
| `chores[].notesForNext` | list of objects | What people left for whoever does it next. |
| `chores[].notesForNext[].name` | string | Who wrote it, “You” for the person. |
| `chores[].notesForNext[].note` | string | Their own words. |
| `chores[].takeTurns` | list of strings | Everyone who takes turns, whoever is next first. |
| `chores[].next` | list of objects | Whose turn it is the next times it is due, if it is done on each of these days. |
| `chores[].next[].day` | string | YYYY-MM-DD. |
| `chores[].next[].who` | string | “You” for the person. |
| `chores[].away` | list of objects | Those who take turns but are away now. |
| `chores[].away[].name` | string |  |
| `chores[].away[].back` | string | The day they are back, YYYY-MM-DD. |
| `chores[].parts` | list of objects | What it takes, for a chore that several people do together. |
| `chores[].parts[].name` | string |  |
| `chores[].parts[].doneBy` | list of strings | Who did it this time, “You” for the person. Missing while nobody has. |
| `chores[].place` | string | Like Kitchen. |
| `chores[].notes` | string |  |
| `count` | integer |  |
| `untrusted` | object |  |
| `untrusted.source` | string |  |
| `untrusted.notice` | string |  |

## See when a chore was last done

`chores.last.v1`

Says when one chore was last done, when it is next due, and the dates before with their notes. Use this when the person asks “when did I last change the filter?” or how often they really do something.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("chores.last.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The chore's id, when you have it from another answer. |
| `name` | string | The chore's name, or enough words of it to fit only one, like “water filter”. |
| `limit` | integer | How many past dates to give, newest first (5 when left out) 1 to 4000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `chore` | object |  |
| `chore.id` | string |  |
| `chore.name` | string |  |
| `chore.every` | integer |  |
| `chore.unit` | "day", "week", "month", "year" |  |
| `chore.rhythm` | string | How often, like “every 3 months”. |
| `chore.place` | string |  |
| `chore.notes` | string |  |
| `chore.months` | list of integers |  |
| `chore.season` | string | The months it is done in, like “April to October”. |
| `chore.status` | "due", "soon", "later", "paused" |  |
| `chore.when` | string | In words, like “due 3 days ago”, “not done yet” or “put off to 12 Jan”. |
| `chore.due` | string | The day it is next due, YYYY-MM-DD. |
| `chore.lastDone` | string | The day it was last done, YYYY-MM-DD. |
| `chore.last` | string | In words, like “last done 2 Nov”. |
| `chore.doneToday` | boolean |  |
| `chore.putOff` | boolean |  |
| `chore.times` | integer |  |
| `chore.usually` | string | How often it really gets done, like “every 4 months”. |
| `answer` | string | The answer in a sentence. |
| `history` | list of objects |  |
| `history[].date` | string |  |
| `history[].note` | string |  |
| `total` | integer |  |

## List deleted chores

`chores.deleted.v1`

Lists the chores that were deleted and can still be brought back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("chores.deleted.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `chores` | list of objects |  |
| `chores[].id` | string |  |
| `chores[].name` | string |  |
| `chores[].when` | string | Like “deleted 2 Nov”. |

## Name chores for a link

`chores.linked.items.v1`

For links between items of different apps: what the chores with these keys are called, or which chores a few words find: the person's own, and the ones the team in front shares. Only Mini's own linking asks this. To find out more, use chores.last.v1, or chores.team.v1 for the team's.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("chores.linked.items.v1", {});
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

## Export the chores

`chores.export.v1`

Returns every chore as a file: csv for a spreadsheet, with every day it was done, which chores.import.v1 reads back exactly, or ics for a calendar, with each chore once on the day it is due next. Saves nothing by itself.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("chores.export.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `format` | "csv", "ics" | csv without it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string | A name for the file. |
| `text` | string |  |
| `count` | integer |  |

## Check a list of chores before importing

`chores.import.preview.v1`

Says what importing a CSV file would add, which chores are already here and which rows are left out and why. Changes nothing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("chores.import.preview.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. At most 1000000 characters. |
| `columns` | object | Which column holds what. Left out, it is guessed from the column names. |
| `columns.name` | integer | The column with the name, the first is 0; -1 is none. At least -1. |
| `columns.often` | integer | How often, in words or as a number of days. At least -1. |
| `columns.last` | integer | When it was last done. At least -1. |
| `columns.place` | integer | The place or room. At least -1. |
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
| `columns` | list of strings |  |
| `used` | object | The column each was read from, -1 for none. |
| `used.name` | integer |  |
| `used.often` | integer |  |
| `used.last` | integer |  |
| `used.place` | integer |  |
| `dayFirst` | boolean |  |
| `dayExample` | object | A date that fits both ways, and how it was read. |
| `dayExample.text` | string |  |
| `dayExample.date` | string |  |

## See the last import

`chores.import.last.v1`

The last file that was imported and can still be taken back, when there is one.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("chores.import.last.v1", {});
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

## Record a chore as done

`chores.done.v1`

Records that a chore was done, today or on a day before, with an optional note such as what was used or who did it. The next date counts from that day. Marking the same day twice keeps one entry. Use this when the person says they did it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.done.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The chore's id, when you have it from another answer. |
| `name` | string | The chore's name, or enough words of it to fit only one, like “water filter”. |
| `date` | string | The day it was done: YYYY-MM-DD, “today” (the default) or “yesterday”. |
| `note` | string | What was used, who did it, the reading on the meter. At most 600 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `chore` | object |  |
| `chore.id` | string |  |
| `chore.name` | string |  |
| `chore.every` | integer |  |
| `chore.unit` | "day", "week", "month", "year" |  |
| `chore.rhythm` | string | How often, like “every 3 months”. |
| `chore.place` | string |  |
| `chore.notes` | string |  |
| `chore.months` | list of integers |  |
| `chore.season` | string | The months it is done in, like “April to October”. |
| `chore.status` | "due", "soon", "later", "paused" |  |
| `chore.when` | string | In words, like “due 3 days ago”, “not done yet” or “put off to 12 Jan”. |
| `chore.due` | string | The day it is next due, YYYY-MM-DD. |
| `chore.lastDone` | string | The day it was last done, YYYY-MM-DD. |
| `chore.last` | string | In words, like “last done 2 Nov”. |
| `chore.doneToday` | boolean |  |
| `chore.putOff` | boolean |  |
| `chore.times` | integer |  |
| `chore.usually` | string | How often it really gets done, like “every 4 months”. |
| `date` | string | The day it was recorded on. |
| `already` | boolean | It was marked done on that day before, so nothing was added. |
| `undo` | object or null | How to take this change back: one of Chores' own actions and its input, with what it does in a line. Null when nothing changed. |

## Add a chore

`chores.add.v1`

Adds something that needs doing every so often, like changing a filter every 3 months. Use this when the person wants to keep track of when they last did something. For one task or an appointment use the board or the calendar instead.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.add.v1", { name: "Trip", rhythm: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | What needs doing, like “Change the water filter”. At most 200 characters. |
| `rhythm` (needed) | string | How often, like “every 3 months”, “every 2 weeks”, “weekly” or “yearly”. At most 40 characters. |
| `place` | string | A place or group, like Kitchen or Car. At most 200 characters. |
| `notes` | string | Part number, how to do it. At most 4000 characters. |
| `months` | list of integers | Only in these months, 1 (January) to 12. Empty or left out: all year. |
| `lastDone` | string | The day it was last done as YYYY-MM-DD, or “today” or “yesterday”. Left out or “unknown”: it is due as “not done yet”. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `chore` | object |  |
| `chore.id` | string |  |
| `chore.name` | string |  |
| `chore.every` | integer |  |
| `chore.unit` | "day", "week", "month", "year" |  |
| `chore.rhythm` | string | How often, like “every 3 months”. |
| `chore.place` | string |  |
| `chore.notes` | string |  |
| `chore.months` | list of integers |  |
| `chore.season` | string | The months it is done in, like “April to October”. |
| `chore.status` | "due", "soon", "later", "paused" |  |
| `chore.when` | string | In words, like “due 3 days ago”, “not done yet” or “put off to 12 Jan”. |
| `chore.due` | string | The day it is next due, YYYY-MM-DD. |
| `chore.lastDone` | string | The day it was last done, YYYY-MM-DD. |
| `chore.last` | string | In words, like “last done 2 Nov”. |
| `chore.doneToday` | boolean |  |
| `chore.putOff` | boolean |  |
| `chore.times` | integer |  |
| `chore.usually` | string | How often it really gets done, like “every 4 months”. |
| `undo` | object | How to take this change back: one of Chores' own actions and its input, with what it does in a line. |

## Add several chores

`chores.addmany.v1`

Adds up to 50 chores at once. One that has the name of a chore already there is skipped.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.addmany.v1", { chores: [ { name: "Trip", rhythm: "…" } ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `chores` (needed) | list of objects | At most 50. |
| `chores[].name` | string | What needs doing, like “Change the water filter”. At most 200 characters. |
| `chores[].rhythm` | string | How often, like “every 3 months”, “every 2 weeks”, “weekly” or “yearly”. At most 40 characters. |
| `chores[].place` | string | A place or group, like Kitchen or Car. At most 200 characters. |
| `chores[].notes` | string | Part number, how to do it. At most 4000 characters. |
| `chores[].months` | list of integers | Only in these months, 1 (January) to 12. Empty or left out: all year. |
| `chores[].lastDone` | string | The day it was last done as YYYY-MM-DD, or “today” or “yesterday”. Left out or “unknown”: it is due as “not done yet”. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `added` | list of objects |  |
| `added[].id` | string |  |
| `added[].name` | string |  |
| `added[].every` | integer |  |
| `added[].unit` | "day", "week", "month", "year" |  |
| `added[].rhythm` | string | How often, like “every 3 months”. |
| `added[].place` | string |  |
| `added[].notes` | string |  |
| `added[].months` | list of integers |  |
| `added[].season` | string | The months it is done in, like “April to October”. |
| `added[].status` | "due", "soon", "later", "paused" |  |
| `added[].when` | string | In words, like “due 3 days ago”, “not done yet” or “put off to 12 Jan”. |
| `added[].due` | string | The day it is next due, YYYY-MM-DD. |
| `added[].lastDone` | string | The day it was last done, YYYY-MM-DD. |
| `added[].last` | string | In words, like “last done 2 Nov”. |
| `added[].doneToday` | boolean |  |
| `added[].putOff` | boolean |  |
| `added[].times` | integer |  |
| `added[].usually` | string | How often it really gets done, like “every 4 months”. |
| `skipped` | list of strings | Names that were there already. |
| `undo` | object | How to take this change back: one of Chores' own actions and its input, with what it does in a line. |

## Change a chore

`chores.update.v1`

Changes a chore's name, how often it is done, its place, notes or months, or pauses it and brings it back. Fields left out stay as they are; an empty text or list takes that field away. Its history stays.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The chore's id. |
| `name` | string | What needs doing, like “Change the water filter”. At most 200 characters. |
| `rhythm` | string | How often, like “every 3 months”, “every 2 weeks”, “weekly” or “yearly”. At most 40 characters. |
| `place` | string | A place or group, like Kitchen or Car. At most 200 characters. |
| `notes` | string | Part number, how to do it. At most 4000 characters. |
| `months` | list of integers | Only in these months, 1 (January) to 12. Empty or left out: all year. |
| `paused` | boolean | True: it is never due until it is turned on again. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `chore` | object |  |
| `chore.id` | string |  |
| `chore.name` | string |  |
| `chore.every` | integer |  |
| `chore.unit` | "day", "week", "month", "year" |  |
| `chore.rhythm` | string | How often, like “every 3 months”. |
| `chore.place` | string |  |
| `chore.notes` | string |  |
| `chore.months` | list of integers |  |
| `chore.season` | string | The months it is done in, like “April to October”. |
| `chore.status` | "due", "soon", "later", "paused" |  |
| `chore.when` | string | In words, like “due 3 days ago”, “not done yet” or “put off to 12 Jan”. |
| `chore.due` | string | The day it is next due, YYYY-MM-DD. |
| `chore.lastDone` | string | The day it was last done, YYYY-MM-DD. |
| `chore.last` | string | In words, like “last done 2 Nov”. |
| `chore.doneToday` | boolean |  |
| `chore.putOff` | boolean |  |
| `chore.times` | integer |  |
| `chore.usually` | string | How often it really gets done, like “every 4 months”. |
| `undo` | object | How to take this change back: one of Chores' own actions and its input, with what it does in a line. |

## Put a chore off

`chores.putoff.v1`

Moves when a chore is next due without marking it done. Use this when the person says “not now”. Give how long, or a date; “clear” goes back to its own date.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.putoff.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The chore's id, when you have it from another answer. |
| `name` | string | The chore's name, or enough words of it to fit only one, like “water filter”. |
| `by` | "few-days", "week", "month" | A few days is three; counted from today, or from its date when that is still ahead. |
| `to` | string | A day after today, YYYY-MM-DD, in place of “by”. |
| `clear` | boolean | Stop putting it off. |
| `back` | object | Only for undo: give it exactly as the answer to putting it off had it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `chore` | object |  |
| `chore.id` | string |  |
| `chore.name` | string |  |
| `chore.every` | integer |  |
| `chore.unit` | "day", "week", "month", "year" |  |
| `chore.rhythm` | string | How often, like “every 3 months”. |
| `chore.place` | string |  |
| `chore.notes` | string |  |
| `chore.months` | list of integers |  |
| `chore.season` | string | The months it is done in, like “April to October”. |
| `chore.status` | "due", "soon", "later", "paused" |  |
| `chore.when` | string | In words, like “due 3 days ago”, “not done yet” or “put off to 12 Jan”. |
| `chore.due` | string | The day it is next due, YYYY-MM-DD. |
| `chore.lastDone` | string | The day it was last done, YYYY-MM-DD. |
| `chore.last` | string | In words, like “last done 2 Nov”. |
| `chore.doneToday` | boolean |  |
| `chore.putOff` | boolean |  |
| `chore.times` | integer |  |
| `chore.usually` | string | How often it really gets done, like “every 4 months”. |
| `undo` | object or null | How to take this change back: one of Chores' own actions and its input, with what it does in a line. Null when nothing changed. |

## Correct a date in a chore's history

`chores.entry.update.v1`

Changes the day or the note of one time a chore was done. The next date follows from it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.entry.update.v1", { id: "<its id>", date: "2026-12-28" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The chore's id. |
| `date` (needed) | string | The day as it is in the history, YYYY-MM-DD. |
| `to` | string | The right day: YYYY-MM-DD, “today” or “yesterday”. |
| `note` | string | The new note; empty takes it away. At most 600 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `chore` | object |  |
| `chore.id` | string |  |
| `chore.name` | string |  |
| `chore.every` | integer |  |
| `chore.unit` | "day", "week", "month", "year" |  |
| `chore.rhythm` | string | How often, like “every 3 months”. |
| `chore.place` | string |  |
| `chore.notes` | string |  |
| `chore.months` | list of integers |  |
| `chore.season` | string | The months it is done in, like “April to October”. |
| `chore.status` | "due", "soon", "later", "paused" |  |
| `chore.when` | string | In words, like “due 3 days ago”, “not done yet” or “put off to 12 Jan”. |
| `chore.due` | string | The day it is next due, YYYY-MM-DD. |
| `chore.lastDone` | string | The day it was last done, YYYY-MM-DD. |
| `chore.last` | string | In words, like “last done 2 Nov”. |
| `chore.doneToday` | boolean |  |
| `chore.putOff` | boolean |  |
| `chore.times` | integer |  |
| `chore.usually` | string | How often it really gets done, like “every 4 months”. |
| `undo` | object | How to take this change back: one of Chores' own actions and its input, with what it does in a line. |

## Take a date out of a chore's history

`chores.entry.remove.v1`

Removes one time a chore was marked done, for one that was marked by mistake. The answer says how to put it back.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.entry.remove.v1", { id: "<its id>", date: "2026-12-28" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The chore's id. |
| `date` (needed) | string | The day as it is in the history, YYYY-MM-DD. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `chore` | object |  |
| `chore.id` | string |  |
| `chore.name` | string |  |
| `chore.every` | integer |  |
| `chore.unit` | "day", "week", "month", "year" |  |
| `chore.rhythm` | string | How often, like “every 3 months”. |
| `chore.place` | string |  |
| `chore.notes` | string |  |
| `chore.months` | list of integers |  |
| `chore.season` | string | The months it is done in, like “April to October”. |
| `chore.status` | "due", "soon", "later", "paused" |  |
| `chore.when` | string | In words, like “due 3 days ago”, “not done yet” or “put off to 12 Jan”. |
| `chore.due` | string | The day it is next due, YYYY-MM-DD. |
| `chore.lastDone` | string | The day it was last done, YYYY-MM-DD. |
| `chore.last` | string | In words, like “last done 2 Nov”. |
| `chore.doneToday` | boolean |  |
| `chore.putOff` | boolean |  |
| `chore.times` | integer |  |
| `chore.usually` | string | How often it really gets done, like “every 4 months”. |
| `undo` | object | How to take this change back: one of Chores' own actions and its input, with what it does in a line. |

## Bring back a deleted chore

`chores.restore.v1`

Brings back a chore deleted in the last 30 days, with its history as it was.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.restore.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The chore's id, when you have it from another answer. |
| `name` | string | The chore's name, or enough words of it to fit only one, like “water filter”. |
| `ids` | list of strings | Several at once, by id. At most 50. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `restored` | list of objects |  |
| `restored[].id` | string |  |
| `restored[].name` | string |  |
| `undo` | object | How to take this change back: one of Chores' own actions and its input, with what it does in a line. |

## Import a list of chores

`chores.import.v1`

Adds the chores of a CSV file that Chores made, or of any list with a name and how often, and when it was last done and where when it has them. Chores that are already here are not added again. Check it first with chores.import.preview.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.import.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. At most 1000000 characters. |
| `columns` | object | Which column holds what. Left out, it is guessed from the column names. |
| `columns.name` | integer | The column with the name, the first is 0; -1 is none. At least -1. |
| `columns.often` | integer | How often, in words or as a number of days. At least -1. |
| `columns.last` | integer | When it was last done. At least -1. |
| `columns.place` | integer | The place or room. At least -1. |
| `dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. |
| `name` | string | The file's name, to show the person. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `added` | integer |  |
| `alreadyHere` | integer |  |
| `leftOut` | integer |  |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Chores's own actions and its input, with what it does. Mini's bar offers it on the person's press. |

## Take back an import

`chores.import.undo.v1`

Removes the chores one import added. Chores the person did or changed since then stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("chores.import.undo.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The import's id, from chores.import.v1 or chores.import.last.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer |  |
| `message` | string |  |

## Turn the morning reminder for chores on or off

`chores.reminder.set.v1`

Turns Chores' own morning reminder on or off, and sets its time. It says how many chores are due, also when it is their turn on a shared one. Use this when the person asks to be told about their chores each morning. For one reminder at a time they name, use platform.reminder.set.v1. Works only while Mini is open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("chores.reminder.set.v1", { on: true });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `on` (needed) | boolean | true turns the reminder on, false turns it off. |
| `time` | string | When it comes, on a 24-hour clock, like 09:00. Leave it out to keep the time as it is. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `on` | boolean |  |
| `time` | string | The time it is set to, like 09:00, also while it is off. |
| `message` | string |  |
| `undo` | object or null | How to take this change back: one of Chores' own actions and its input, with what it does. Null when it was so already. |

## Change a shared chore

`chores.team.change.v1`

Changes a chore the team shares, for the person: mark it done, put it off, say they are doing it now, ask for help or offer it, pass their turn on, take turns, leave a note, or say which days they are away. Use this when the chore is in “chores.team.v1”. Everyone in the workspace or project sees it at once. For the person's own chores use “chores.done.v1” and “chores.putoff.v1”.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("chores.team.change.v1", { do: "done" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `do` (needed) | "done", "not-done", "put-off", "not-put-off", "on-it", "not-on-it", "ask-for-help", "stop-asking", "help", "stop-helping", "leave-note", "remove-note", "join", "leave", "pass-turn", "away", "not-away" | Each “not-”, “stop-” or “remove-” takes back the person's own word. “away” and “not-away” are for all chores, so they need no name. |
| `name` | string | The chore's name, or enough words of it to fit only one. At most 200 characters. |
| `key` | string | The chore's key from “chores.team.v1”, in place of the name. At most 40 characters. |
| `date` | string | For done and not-done: the day, YYYY-MM-DD, or “today” or “yesterday”. Left out: today. For put-off, in place of “by”: a day after today, YYYY-MM-DD. At most 10 characters. |
| `note` | string | For done, ask-for-help and leave-note: the person's own words, which the team reads. At most 300 characters. |
| `by` | "few-days", "week", "month" | For put-off: how long. A few days is three. |
| `person` | string | For pass-turn: who gets it, one of those who take turns. At most 200 characters. |
| `from` | string | For away: the first day away, YYYY-MM-DD. Left out: today. At most 10 characters. |
| `until` | string | For away: the day they are back, YYYY-MM-DD. At most 10 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string | What was changed, in a sentence or two. |
| `place` | string | The workspace or project that shares the chore. |
| `chore` | object |  |
| `chore.key` | string |  |
| `chore.name` | string |  |
| `chore.status` | "due", "soon", "later", "paused" |  |
| `chore.pausedBy` | string | Who paused it, “You” for the person. It is due for nobody until someone turns it on again. |
| `chore.when` | string | In words, like “due 3 days ago”. |
| `chore.howOften` | string | Like “every week”. |
| `chore.due` | string | The day it is next due, YYYY-MM-DD. |
| `chore.lastDone` | string | YYYY-MM-DD. |
| `chore.lastDoneBy` | list of strings | “You” for the person. |
| `chore.turn` | string | Whose turn it is, “You” for the person. Missing when nobody takes turns on it or all of them are away. |
| `chore.onItNow` | string | Who has begun with it today, “You” for the person, so nobody else needs to. |
| `chore.asksForHand` | object | Whoever has the turn asks someone else to do it this time, and nobody has offered yet. |
| `chore.asksForHand.name` | string |  |
| `chore.asksForHand.note` | string | Their own words with it. |
| `chore.doneFor` | string | Who asked, when “turn” does it for them this time. |
| `chore.notesForNext` | list of objects | What people left for whoever does it next. |
| `chore.notesForNext[].name` | string | Who wrote it, “You” for the person. |
| `chore.notesForNext[].note` | string | Their own words. |
| `chore.takeTurns` | list of strings | Everyone who takes turns, whoever is next first. |
| `chore.next` | list of objects | Whose turn it is the next times it is due, if it is done on each of these days. |
| `chore.next[].day` | string | YYYY-MM-DD. |
| `chore.next[].who` | string | “You” for the person. |
| `chore.away` | list of objects | Those who take turns but are away now. |
| `chore.away[].name` | string |  |
| `chore.away[].back` | string | The day they are back, YYYY-MM-DD. |
| `chore.parts` | list of objects | What it takes, for a chore that several people do together. |
| `chore.parts[].name` | string |  |
| `chore.parts[].doneBy` | list of strings | Who did it this time, “You” for the person. Missing while nobody has. |
| `chore.place` | string | Like Kitchen. |
| `chore.notes` | string |  |
| `untrusted` | object |  |
| `untrusted.source` | string |  |
| `untrusted.notice` | string |  |

## Add a shared chore

`chores.team.add.v1`

Adds a chore to the list that the team in front shares, like “take out the bins” every week. Use this when the person says it is for everyone in the team, the flat or the family. Everyone in the workspace or project sees it at once, and nobody takes turns on it until they join. For a chore of the person's own use “chores.add.v1”.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("chores.team.add.v1", { name: "Trip", rhythm: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | What needs doing, like “Change the water filter”. At most 200 characters. |
| `rhythm` (needed) | string | How often, like “every 3 months”, “every 2 weeks”, “weekly” or “yearly”. At most 40 characters. |
| `place` | string | A place or group, like Kitchen or Car. At most 200 characters. |
| `notes` | string | Part number, how to do it. At most 4000 characters. |
| `months` | list of integers | Only in these months, 1 (January) to 12. Empty or left out: all year. |
| `lastDone` | string | The day it was last done as YYYY-MM-DD, or “today” or “yesterday”. Left out or “unknown”: it is due as “not done yet”. |
| `parts` | list of strings | What it takes, when several people do it together, each a few words. At most 12. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string | What was changed, in a sentence or two. |
| `place` | string | The workspace or project that shares the chore. |
| `chore` | object |  |
| `chore.key` | string |  |
| `chore.name` | string |  |
| `chore.status` | "due", "soon", "later", "paused" |  |
| `chore.pausedBy` | string | Who paused it, “You” for the person. It is due for nobody until someone turns it on again. |
| `chore.when` | string | In words, like “due 3 days ago”. |
| `chore.howOften` | string | Like “every week”. |
| `chore.due` | string | The day it is next due, YYYY-MM-DD. |
| `chore.lastDone` | string | YYYY-MM-DD. |
| `chore.lastDoneBy` | list of strings | “You” for the person. |
| `chore.turn` | string | Whose turn it is, “You” for the person. Missing when nobody takes turns on it or all of them are away. |
| `chore.onItNow` | string | Who has begun with it today, “You” for the person, so nobody else needs to. |
| `chore.asksForHand` | object | Whoever has the turn asks someone else to do it this time, and nobody has offered yet. |
| `chore.asksForHand.name` | string |  |
| `chore.asksForHand.note` | string | Their own words with it. |
| `chore.doneFor` | string | Who asked, when “turn” does it for them this time. |
| `chore.notesForNext` | list of objects | What people left for whoever does it next. |
| `chore.notesForNext[].name` | string | Who wrote it, “You” for the person. |
| `chore.notesForNext[].note` | string | Their own words. |
| `chore.takeTurns` | list of strings | Everyone who takes turns, whoever is next first. |
| `chore.next` | list of objects | Whose turn it is the next times it is due, if it is done on each of these days. |
| `chore.next[].day` | string | YYYY-MM-DD. |
| `chore.next[].who` | string | “You” for the person. |
| `chore.away` | list of objects | Those who take turns but are away now. |
| `chore.away[].name` | string |  |
| `chore.away[].back` | string | The day they are back, YYYY-MM-DD. |
| `chore.parts` | list of objects | What it takes, for a chore that several people do together. |
| `chore.parts[].name` | string |  |
| `chore.parts[].doneBy` | list of strings | Who did it this time, “You” for the person. Missing while nobody has. |
| `chore.place` | string | Like Kitchen. |
| `chore.notes` | string |  |
| `untrusted` | object |  |
| `untrusted.source` | string |  |
| `untrusted.notice` | string |  |

## Delete a chore

`chores.delete.v1`

Deletes a chore with its history. It can be brought back for 30 days. To only stop it for a while, pause it with chores.update.v1.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("chores.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The chore's id, when you have it from another answer. |
| `name` | string | The chore's name, or enough words of it to fit only one, like “water filter”. |
| `ids` | list of strings | Several at once, by id. At most 50. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deleted` | list of objects |  |
| `deleted[].id` | string |  |
| `deleted[].name` | string |  |
| `undo` | object | How to take this change back: one of Chores' own actions and its input, with what it does in a line. |
