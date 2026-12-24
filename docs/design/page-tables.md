# A table on a web page, kept up to date in Tables

"Get a table from this page" copies a table once. "Keep it up to date" makes it a CSV file in the workspace that follows the page: the
exchange rates, the league, the price list. The person works in that file as in any other. They add columns, write notes, correct a
figure, sort, and nothing of that is lost when the page changes.

## Who does what

| | Where | What it knows |
| --- | --- | --- |
| Reading the table, when, and what is said when the page cannot be read | The Browser's page watcher ([page-watch.md](page-watch.md)): a watch with a `table`, as `part` makes one of a part | The page's address and which table on it |
| Putting it into the file | Tables: `tables.page.start.v1` and `tables.page.update.v1` (`apps/tables/src/pageMerge.ts`, `pageLink.ts`) | The file, the page's table as it was the last time, and the page's name and address to say where it is from |

The Browser sends the whole table after every check that could read it, so Tables never asks the Browser for anything. Tables compares three tables: the page the last time, the page
now, and the file as it is now.

## What changes in the file

| On the page | In the file |
| --- | --- |
| A cell changed, and the file's cell is as the page had it | It gets the page's new words |
| A cell changed, and the person had written something else there | **Theirs stays.** The row says what the page has now |
| A row is new | It comes at the end, whatever order the file is in |
| A row is gone | It stays, and says "Not on the page". When it comes back it goes on |
| Nothing changed | The file is not touched |
| A column moved | Nothing: columns go by their names |
| A new column | It is not added. The line over the table says so |

* **Rows go by a column that names them** (`keyOf`): the first in which all rows differ and that holds words, else a number that is no
  running count, else two columns together, else the whole row. Capitals, spaces and the way a number is written do not count.
* **Rows that cannot be told apart** (the same name twice) are left alone, and counted.
* **What the person took out stays out**: a row they removed does not come back, a column they removed is no longer filled.
* **What the person moved or renamed** is found again: a column by its name, else by its old place under a new name.
* **A cell that a spreadsheet program rewrote** ("1,204.50" to "1204.5", a date in another order that can be read in only one way) is no edit. New figures are then
  written the way the file writes them.
* **The column "On the page"** says for each row what happened last, and when: `2026-12-24 16:58 Changed: Price was 12.00`, `New`,
  `Not on the page`, `Yours kept: the page has 11.50`. It is an ordinary column, so it can be sorted, filtered, asked about, seen in any other
  program and by whoever shares the file. The person may remove it, and it does not come back; words of their own in it are not written over.

## When it pauses

Wrong data is worse than old data. The update stops, writes nothing, says why in one sentence, and goes on only when the person says so
("Use it as it is now") or the page is as before again:

* the table is not on the page (`part_gone` in the watcher, told after two checks);
* a column that is followed is not there: `The table has no column “Price” any more. It has “Cost” now.`;
* a table without names for its columns has more or fewer of them;
* a column held numbers and now holds words, or the other way round: a column was put in, or two changed places under the same names;
* the money or the way of writing numbers changed: `“Price” was in $ and is in € now`, 1,204.50 that became 1.204,50;
* fewer than one in five of the rows are ones it had (five rows or more), or most of its rows are no longer in the file.

It **waits**, and tries again at the next check, while the file has changes in Tables that are not saved, another program has it open, or
somebody saved it at that very moment (after four tries). The page's table is kept meanwhile, so it goes in as soon as the way is free. Nothing of the page is lost meanwhile, because it is always compared with the last time that was
written.

## Two people in one file

Only the file as it is at that moment counts. It is read, changed cell by cell and put in place in one step, only if it is still byte for byte what
was read (`replaceFile`); otherwise all of it is done again from the new file. A table shared in the team's rooms is no file and cannot follow a page.

## Limits

Pages out of a private tab are never followed. The page is read signed in nowhere, so what only a signed-in person sees cannot be followed, and that is
said at the start. A page's table is read up to 2,000 rows, 60 columns and 600 KB; of a longer one (or of a list that loads as it scrolls) no row is
called gone. The file may be up to 4 MB. CSV and TSV only: Mini's workers cannot open a zip. An agent cannot start or change such a link.
