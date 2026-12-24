# Tables: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Open Excel (.xlsx) and CSV files from your workspace as tables and ask them something in plain words: what was spent on each category, how many orders each month. Every figure is counted from the table, and pressing it shows the rows behind it. Find, sort, keep only some rows, change cells, rows and columns, and save back to the same file. Add columns from another table, or see what is new, gone and changed between two. Start a new table, paste one, or take one from a web page. In a team workspace, share a copy that several people edit at once. Its id is `dev.mini.tables`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Open a table](#open-a-table) | Shows a CSV or Excel file of the workspace to the person in Tables. | Reads |
| [Choose a table to open](#choose-a-table-to-open) |  | Reads |
| [New table](#new-table) | Shows the person an empty table to type into. | Reads |
| [Find in the table](#find-in-the-table) |  | Reads |
| [Ask about the table](#ask-about-the-table) | Puts the person in the field where they can ask something of the table that is open. | Reads |
| [See what a table holds](#see-what-a-table-holds) | For Mini's Agent only, when the person asks it about a CSV or Excel file: the sheets, the columns with their kinds, how far numbers and dates run and values that come up often, how many rows there are, and questions worth asking. | Reads |
| [Answer from a table](#answer-from-a-table) | For Mini's Agent only, when the person asks it about a CSV or Excel file: counts, adds up, averages, compares or picks rows, and answers the figures, the sentence the question was understood as (say) and up to 10 of the rows behind them. | Reads |
| [Tables a log can go into](#tables-a-log-can-go-into) | The names of the CSV tables in the workspace, newest first, for the list a person chooses a log's table from. | Reads |
| [Name team tables for a link](#name-team-tables-for-a-link) | For links between items of different apps: what the tables with these keys are called, or which ones a few words find, among those the team shares here. | Reads |
| [Remove a table from the recent list](#remove-a-table-from-the-recent-list) | Takes a file off the list of tables opened lately. | Changes |
| [Add rows to a log](#add-rows-to-a-log) | Adds rows at the end of a CSV table of the workspace, for a log the person set up. | Changes |
| [Make a table for a log](#make-a-table-for-a-log) | Makes an empty CSV table with these columns in the workspace folder, for a log the person set up. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `open.file` (Open in Tables) and `open.table` (Open in Tables).

## Open a table

`tables.open.v1`

Shows a CSV or Excel file of the workspace to the person in Tables. It only opens the view: nothing that is in the file is answered.

**Changes nothing. Nobody is asked.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("tables.open.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `path` | string | Workspace-relative path of a .csv, .tsv or .xlsx file. Leave it out to show the person the files they can choose from. |
| `sheet` | string | The sheet to show. |
| `ask` | object | An answer to show, as open.ask of tables.answer.v1 gave it. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Choose a table to open

`tables.choose.v1`



**Changes nothing. Nobody is asked.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("tables.choose.v1", {});
```

It takes nothing.

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## New table

`tables.new.v1`

Shows the person an empty table to type into. It is no file until they save it.

**Changes nothing. Nobody is asked.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("tables.new.v1", {});
```

It takes nothing.

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Find in the table

`tables.find.v1`



**Changes nothing. Nobody is asked.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("tables.find.v1", {});
```

It takes nothing.

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Ask about the table

`tables.ask.v1`

Puts the person in the field where they can ask something of the table that is open. Nothing is asked for them, and nothing of the table is answered: that is tables.answer.v1.

**Changes nothing. Nobody is asked.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("tables.ask.v1", {});
```

It takes nothing.

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## See what a table holds

`tables.look.v1`

For Mini's Agent only, when the person asks it about a CSV or Excel file: the sheets, the columns with their kinds, how far numbers and dates run and values that come up often, how many rows there are, and questions worth asking. Never whole rows. Ask with tables.answer.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("tables.look.v1", { path: "todo.md" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `path` (needed) | string | Workspace-relative path of a .csv, .tsv or .xlsx file. |
| `sheet` | string | The sheet's name. Left out: the first sheet. |
| `asked` | boolean | Mini fills this in. Leave it out. |
| `dayFirst` | boolean | Mini fills this in. Leave it out. |
| `tzOffsetMinutes` | number | Mini fills this in. Leave it out. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Answer from a table

`tables.answer.v1`

For Mini's Agent only, when the person asks it about a CSV or Excel file: counts, adds up, averages, compares or picks rows, and answers the figures, the sentence the question was understood as (say) and up to 10 of the rows behind them. Tables does the counting: give its figures as they are, never your own from the rows, and tell the person what notes say. When the question is not clear (clear: false) nothing was counted: ask again with ask, or ask the person.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("tables.answer.v1", { path: "todo.md" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `path` (needed) | string | Workspace-relative path of a .csv, .tsv or .xlsx file. |
| `sheet` | string | The sheet's name. Left out: the first sheet. |
| `question` | string | One question in plain English words, such as: total amount for each category in March. |
| `ask` | object | The question put together from names exactly as tables.look.v1 gives them. Use it when the words were not clear. |
| `ask.measure` | object | The figure. rows counts rows, middle is the median, different counts different values. All but rows need a column; sum only one with adds: true. |
| `ask.measure.of` | "rows", "sum", "average", "middle", "lowest", "highest", "different" |  |
| `ask.measure.column` | string |  |
| `ask.by` | object | One figure for each value of a column. every is for dates. |
| `ask.by.column` | string |  |
| `ask.by.every` | "day", "week", "month", "quarter", "year", "weekday" |  |
| `ask.only` | list of objects | Conditions on the rows, all of which must hold. |
| `ask.only[].column` | string |  |
| `ask.only[].is` | "any", "none", "has", "between", "outside", "weekday", "empty", "filled" |  |
| `ask.only[].values` | list of strings | For any and none: values as the cells write them. |
| `ask.only[].text` | string | For has. |
| `ask.only[].from` | any | For between and outside: a number, or a date as YYYY-MM-DD. |
| `ask.only[].to` | any | The other end, included. |
| `ask.only[].days` | list of strings | For weekday: Monday, Tuesday and so on. |
| `ask.order` | "most", "least", "own", "latest" | Of the groups; needs by. |
| `ask.top` | integer | Only the first so many groups; needs by. |
| `ask.share` | boolean | Each group as a part of the whole; needs by, with rows or sum. |
| `ask.mean` | boolean | The average of the groups' figures, such as spending per month; needs by. |
| `ask.pick` | object | Single rows, such as the 5 biggest orders: measure rows with this. |
| `ask.pick.column` | string |  |
| `ask.pick.down` | boolean | true for the highest. |
| `ask.pick.top` | integer |  |
| `ask.compare` | object | Two stretches of a date column side by side, without by. |
| `ask.compare.column` | string |  |
| `ask.compare.of` | list of objects | At most 2. |
| `asked` | boolean | Mini fills this in. Leave it out. |
| `dayFirst` | boolean | Mini fills this in. Leave it out. |
| `tzOffsetMinutes` | number | Mini fills this in. Leave it out. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Tables a log can go into

`tables.files.v1`

The names of the CSV tables in the workspace, newest first, for the list a person chooses a log's table from. Nothing that is in a file is answered. Agents cannot use it.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("tables.files.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `files` | list of objects |  |

## Name team tables for a link

`tables.linked.items.v1`

For links between items of different apps: what the tables with these keys are called, or which ones a few words find, among those the team shares here. Never a file of the person's own, a column or a cell. Only Mini's own linking asks this, for the person: an assistant gets an empty list, which does not mean that there are none.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("tables.linked.items.v1", {});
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

## Remove a table from the recent list

`tables.forget.v1`

Takes a file off the list of tables opened lately. The file itself is never touched.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("tables.forget.v1", { path: "todo.md" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `path` (needed) | string |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Add rows to a log

`tables.append.v1`

Adds rows at the end of a CSV table of the workspace, for a log the person set up. Each cell goes to the column with its name, and a column that is missing is added at the right. What is in the file is never changed and never answered. Agents cannot use it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("tables.append.v1", { path: "todo.md", columns: [ "…" ], rows: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `path` (needed) | string | Workspace-relative path of a .csv or .tsv file. |
| `columns` (needed) | list of strings | At most 20. |
| `rows` (needed) | list of list of stringss | Each row's cells, in the order of columns. At most 500. |
| `once` | boolean | Leave out rows that are at the end of the file already, for a call that is made again. |
| `expectedWorkspace` | string | Reject the write if the active workspace has changed. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `added` | number |  |
| `had` | number | Rows left out because they were there. |
| `why` | string | Why nothing was added, as one word. |
| `words` | string | The same in a sentence for the person. |
| `wait` | boolean | true when the same call works later, with nothing for the person to choose. |

## Make a table for a log

`tables.create.v1`

Makes an empty CSV table with these columns in the workspace folder, for a log the person set up. A name that is taken is never written over. Agents cannot use it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("tables.create.v1", { name: "Trip", columns: [ "…" ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | What the table is called, without an ending. |
| `columns` (needed) | list of strings | At most 20. |
| `expectedWorkspace` | string | Reject the write if the active workspace has changed. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `path` | string | Where the table is, or nothing when it could not be made. |
| `words` | string |  |
