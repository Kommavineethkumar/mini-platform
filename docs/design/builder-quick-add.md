# Builder: add to an app you made without opening it

A person opens Mini's launcher and types "Ana Ruiz, call Friday, Talking". One row says **Add to Customer list: Ana Ruiz**, with
"Contact next Fri 25 December · Stage Talking" under it. Enter adds it, and Mini says so with **Undo**. The page stays closed; an open one
shows the record at once. No model reads the line: the rules are plain code in the app's worker.

## What a line means (`core/app/quickWords.ts`)

Pieces are parted by commas, semicolons or new lines. "Birch, Inc." and a piece in quotes stay whole.

- **The first piece** names the record. An email or a day said in full at its end goes to its field ("Fix the roof by 3 Jan").
  Where records go by a choice, a day or a link (a visit by its result), the first piece is read like the others.
- **The others** go to the first free field they are a value of: a choice's word, the exact name of a linked record, a yes/no field's name
  ("vip", "not vip"), a field by its name ("phone 555 0142", "3 nights"), a day, an email, a phone, a website, a number, #tags.
- **Days**: today, tomorrow, Friday, next Friday (the coming one, as in Mini's own quick add), in 3 days, 3 Jan, 2027-01-03. Without a year it is the next
  one, or for a birthday the last. "3/4/2027" can be two days, so it is none. English only.
- **What cannot be told is not guessed**: a number that fits two fields, a name two records share. A word of two choices goes to the first, and the row
  says which. What is left goes to a notes field, or stays in the name. Only words that lead to
  a day ("call Friday", "by Friday") are left out, since the day says it.

## When the row shows

- **Who is asked** does not change: a made app gets typed words only once the person lets search look in it, or presses "Look in" (CONTRACT § 2).
- The line names the app or its records ("customer Ana Ruiz", "add to customer list: ...", "add Ana Ruiz to customers"), **or** the app got a record in
  the last 14 days and the pieces fit: one is a value only such a table has, or several found a field and none is left. A day alone is not enough.
- One row an app, of at most two apps, under what was found and over rows that take any words. When the app is not sure, the line is a button on
  its own search screen, where nothing else matched.
- A row made of the words before the last key goes at once, so Enter never adds something else than what is typed.

## The press

| | |
| --- | --- |
| All there | the table's own add action runs, as the person (`sideEffect: "local"`) |
| Something must be given | the launcher's form of that action opens, filled in; the row says "Still needs: place" |
| No two may share it, and one has it | "Already in ...", and a press opens that record |
| The same name | it is said in the row; Enter still adds |
| Shared with a workspace | the `-shared` action, which Mini asks about first. There is no Undo |

**Undo** is the app's one action for taking a change back, `<app>.records.undo.v1` (`builder-agent-records.md`): for a day, only the
person's own records, and never over a later change.

A line that begins with "add" or "new" and the word of a record ("add loan Projector") opens Mini's form instead, which says the app and the workspace:
[builder-app-surfaces.md](builder-app-surfaces.md#adding-from-anywhere).

## Limits

- An app installed before this gets it the next time it is changed and added again.
- The one-line box inside ready-made lists (`quick` in `core/ready/spec.ts`) keeps its own rules. Only the shopping list has one, and "2 lemons" is
  a number and a name there. This parser lives in the worker, and the page has no copy of it.
- The parser adds about 6 KB (gzip) to the worker of an app with tables, and to Builder.
