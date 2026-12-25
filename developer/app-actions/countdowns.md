# Countdowns: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

How long until a day comes, and how long it has been since another: an exam, a wedding, the day you stopped smoking. Its id is `dev.mini.countdowns`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [See all countdowns](#see-all-countdowns) | Lists every countdown with how long until it or since it today: those to come first, then those counting up, then those that passed. | Reads |
| [Name countdowns for a link](#name-countdowns-for-a-link) | For links between items of different apps: what the countdowns with these keys are called, or which countdowns a few words find. | Reads |
| [Count to or from a day](#count-to-or-from-a-day) | Adds a countdown to a day, or a count up from a day that has been. | Changes |
| [Change a countdown](#change-a-countdown) | Changes the fields you give and leaves the others as they are. | Changes |
| [Bring back a deleted countdown](#bring-back-a-deleted-countdown) | Brings back a countdown deleted in the last 30 days, as it was. | Changes |
| [Delete a countdown](#delete-a-countdown) | Deletes one countdown. | Deletes |

## See all countdowns

`countdowns.list.v1`

Lists every countdown with how long until it or since it today: those to come first, then those counting up, then those that passed. Use this when they ask how long until something, or how long it has been since something.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("countdowns.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string | YYYY-MM-DD. |
| `countdowns` | list of objects |  |
| `countdowns[].id` | string |  |
| `countdowns[].name` | string |  |
| `countdowns[].date` | string | The day as it was given, YYYY-MM-DD. |
| `countdowns[].time` | string | HH:MM. |
| `countdowns[].yearly` | boolean |  |
| `countdowns[].weekdays` | boolean |  |
| `countdowns[].up` | boolean |  |
| `countdowns[].note` | string |  |
| `countdowns[].tone` | "pink", "violet", "blue", "green", "orange" |  |
| `countdowns[].group` | "coming", "since", "passed" | Still to come, counting up from its day, or passed. |
| `countdowns[].day` | string | The day it counts to: the next one of a yearly date. |
| `countdowns[].days` | integer | Calendar days from today; below 0 the day has been. |
| `countdowns[].count` | string | The number shown, or “Today”. |
| `countdowns[].unit` | string | What the number counts, like “days” or “working days”. Empty with “Today”. |
| `countdowns[].when` | string | The date in words, and how long in years, months and days. |
| `countdowns[].text` | string | All of it in a line, like “Exam: in 80 days, Sunday 14 March 2027”. |

## Name countdowns for a link

`countdowns.linked.items.v1`

For links between items of different apps: what the countdowns with these keys are called, or which countdowns a few words find. Only Mini's own linking asks this. To find out more, use countdowns.list.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("countdowns.linked.items.v1", {});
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

## Count to or from a day

`countdowns.add.v1`

Adds a countdown to a day, or a count up from a day that has been. Give a line in plain words as text, like “Wedding 6 June 2027 5 pm”, or the name and date; a field given counts more than the text. It reminds nobody: use Schedule when they want to be told on the day.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("countdowns.add.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | The name and the day in one line, like “Exam 14 March”. At most 400 characters. |
| `name` | string | What it is, like “Exam”. At most 240 characters. |
| `date` | string | The day, YYYY-MM-DD. |
| `time` | string | The time on a 24-hour clock, HH:MM. Empty for none. |
| `yearly` | boolean | It comes round every year. |
| `weekdays` | boolean | Count Monday to Friday only. |
| `up` | boolean | Count up from the day once it has come. Without it, the countdown moves to Passed. |
| `note` | string | A short note. At most 1000 characters. |
| `tone` | "", "pink", "violet", "blue", "green", "orange" | The colour of its number. Empty for none. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `countdown` | object |  |
| `countdown.id` | string |  |
| `countdown.name` | string |  |
| `countdown.date` | string | The day as it was given, YYYY-MM-DD. |
| `countdown.time` | string | HH:MM. |
| `countdown.yearly` | boolean |  |
| `countdown.weekdays` | boolean |  |
| `countdown.up` | boolean |  |
| `countdown.note` | string |  |
| `countdown.tone` | "pink", "violet", "blue", "green", "orange" |  |
| `countdown.group` | "coming", "since", "passed" | Still to come, counting up from its day, or passed. |
| `countdown.day` | string | The day it counts to: the next one of a yearly date. |
| `countdown.days` | integer | Calendar days from today; below 0 the day has been. |
| `countdown.count` | string | The number shown, or “Today”. |
| `countdown.unit` | string | What the number counts, like “days” or “working days”. Empty with “Today”. |
| `countdown.when` | string | The date in words, and how long in years, months and days. |
| `countdown.text` | string | All of it in a line, like “Exam: in 80 days, Sunday 14 March 2027”. |
| `undo` | object or null | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Change a countdown

`countdowns.update.v1`

Changes the fields you give and leaves the others as they are. Use countdowns.list.v1 first to get its id.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("countdowns.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The countdown's id. |
| `name` | string | What it is, like “Exam”. At most 240 characters. |
| `date` | string | The day, YYYY-MM-DD. |
| `time` | string | The time on a 24-hour clock, HH:MM. Empty for none. |
| `yearly` | boolean | It comes round every year. |
| `weekdays` | boolean | Count Monday to Friday only. |
| `up` | boolean | Count up from the day once it has come. Without it, the countdown moves to Passed. |
| `note` | string | A short note. At most 1000 characters. |
| `tone` | "", "pink", "violet", "blue", "green", "orange" | The colour of its number. Empty for none. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `countdown` | object |  |
| `countdown.id` | string |  |
| `countdown.name` | string |  |
| `countdown.date` | string | The day as it was given, YYYY-MM-DD. |
| `countdown.time` | string | HH:MM. |
| `countdown.yearly` | boolean |  |
| `countdown.weekdays` | boolean |  |
| `countdown.up` | boolean |  |
| `countdown.note` | string |  |
| `countdown.tone` | "pink", "violet", "blue", "green", "orange" |  |
| `countdown.group` | "coming", "since", "passed" | Still to come, counting up from its day, or passed. |
| `countdown.day` | string | The day it counts to: the next one of a yearly date. |
| `countdown.days` | integer | Calendar days from today; below 0 the day has been. |
| `countdown.count` | string | The number shown, or “Today”. |
| `countdown.unit` | string | What the number counts, like “days” or “working days”. Empty with “Today”. |
| `countdown.when` | string | The date in words, and how long in years, months and days. |
| `countdown.text` | string | All of it in a line, like “Exam: in 80 days, Sunday 14 March 2027”. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Bring back a deleted countdown

`countdowns.restore.v1`

Brings back a countdown deleted in the last 30 days, as it was.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("countdowns.restore.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The countdown's id, when you have it from another answer. |
| `name` | string | Its name, or enough words of it to fit only one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `countdown` | object |  |
| `countdown.id` | string |  |
| `countdown.name` | string |  |
| `countdown.date` | string | The day as it was given, YYYY-MM-DD. |
| `countdown.time` | string | HH:MM. |
| `countdown.yearly` | boolean |  |
| `countdown.weekdays` | boolean |  |
| `countdown.up` | boolean |  |
| `countdown.note` | string |  |
| `countdown.tone` | "pink", "violet", "blue", "green", "orange" |  |
| `countdown.group` | "coming", "since", "passed" | Still to come, counting up from its day, or passed. |
| `countdown.day` | string | The day it counts to: the next one of a yearly date. |
| `countdown.days` | integer | Calendar days from today; below 0 the day has been. |
| `countdown.count` | string | The number shown, or “Today”. |
| `countdown.unit` | string | What the number counts, like “days” or “working days”. Empty with “Today”. |
| `countdown.when` | string | The date in words, and how long in years, months and days. |
| `countdown.text` | string | All of it in a line, like “Exam: in 80 days, Sunday 14 March 2027”. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Delete a countdown

`countdowns.delete.v1`

Deletes one countdown. It can be brought back for 30 days.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("countdowns.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The countdown's id, when you have it from another answer. |
| `name` | string | Its name, or enough words of it to fit only one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deleted` | object |  |
| `deleted.id` | string |  |
| `deleted.name` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |
