# Tables: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Open Excel (.xlsx) and CSV files from your workspace as tables and ask them something in plain words: what was spent on each category, how many orders each month. Every figure is counted from the table, and pressing it shows the rows behind it. Find, sort, keep only some rows, change cells, rows and columns, and save back to the same file. Add columns from another table, or see what is new, gone and changed between two. Start a new table, paste one, or take one from a web page. Its id is `dev.mini.tables`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Open a table](#open-a-table) | Shows a CSV or Excel file of the workspace to the person in Tables. | Reads |
| [Choose a table to open](#choose-a-table-to-open) |  | Reads |
| [New table](#new-table) | Shows the person an empty table to type into. | Reads |
| [Find in the table](#find-in-the-table) |  | Reads |
| [Ask about the table](#ask-about-the-table) | Puts the person in the field where they can ask something of the table that is open. | Reads |
| [Remove a table from the recent list](#remove-a-table-from-the-recent-list) | Takes a file off the list of tables opened lately. | Changes |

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

Puts the person in the field where they can ask something of the table that is open. Nothing is asked for them, and nothing of the table is answered.

**Changes nothing. Nobody is asked.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("tables.ask.v1", {});
```

It takes nothing.

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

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
