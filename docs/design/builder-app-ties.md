# Made apps: how the records are linked, and what breaks when one goes (Builder)

A made app keeps clients, their jobs and the visits to them. Somebody removes a client. This page is about two things: what Mini says
before the client is gone, and where a person sees how everything hangs together without removing anything.

## Before a record is removed

`mini.removeRecord(table, id, done?, parts?)` removes one record. When nothing hangs on it, it does so at once. Otherwise it first asks, in
the window Mini draws around a record:

| What the other record is | What is said | What a yes does |
| --- | --- | --- |
| It must have this one (`link!`) | They need it. Move or remove them first. | There is no yes, only **Close** |
| It belongs to this one, and the app said so in `parts` | Removed with it. | It goes too |
| It can have this one (`link`) | Stay, with “Client” empty. | Its link is emptied |
| The person may not change it | Stay as they are, and still name it. | Nothing |

It also says that the comments go out of sight and that a task made from it stays on the Board. Each table is a section with up to five names,
each of which opens. The button says how many go: **Remove**, or **Remove all 4**.

- `done(undo, record)` is called once it is gone. `undo()` brings back everything that went and every link that was emptied. A record that
  somebody changed since keeps what they wrote.
- `parts` are pairs of a table and its link: `[["visits", "client"], ["photos", "visit"]]`. What belongs to a part goes with it.
- **A table can say it once.** `"partOf": "client"` beside its `fields` names the link that says what its records belong to: comments, lines,
  payments, history. They then go with it and come back with it, also from the editor, with no `parts` given.
- **It is worked out again on the press.** When a teammate added a visit while the question was up, that is said first, and nothing is removed.
- **It reads what this page has.** Links from other apps are not looked for, so nothing is said about them.
- A person who may not remove it is asked nothing: the shared records refuse it, as before.
- An example only ever takes examples along.

The `editor` block and all of Mini's ready-made apps remove this way, and Builder writes it into new apps. An app whose own code calls
`mini.table("clients").remove(id)` removes without a question, as before.

## How they are linked

**Records**, then **How they are linked**, in an app where one table has a link to another. For each table:

- **Belongs to**: what it names, and "always" when it must name one. A record of [another app](builder-app-record-links.md) is named by its
  kind only.
- **Has**: the tables that name it, with how many of their records do.
- **When one is removed**: what stays, what is emptied, and what keeps it from going.
- **A link to a record that is gone**, with **Show them** and **Empty it**. Emptying is one act with its Undo. A link that must be there is
  only shown, because an empty one would not fit either.
- **How many have nothing linked to them**, with **Show them**: those can go without anything else changing.

While shared records cannot be reached, nothing is said to be gone: it may only not be here yet. A person who may only look at them is not
told either, because it is not theirs to mend.

**Delete** in [the table](builder-app-records-table.md) says the same before many go: "4 jobs stay, with “Client” empty."

## Where it is

- `app/removeRecord.ts` works it out and asks; `app/openRecord.ts` draws the question. Both are in the page.
- `app/tiesPanel.ts` is the screen, in the file that the Records window loads when it is opened.
- Tests: `test/app-ties.test.ts`, `test/app-ties-panel.test.ts`.
