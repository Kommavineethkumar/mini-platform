# Numbers that name records (INV-0042)

An invoice, a ticket or a job is called by its number. In an app that Builder makes, Mini gives that number: each once, also to two
people who add at the same moment, and to somebody who added without a connection.

## What the app says

```json
{"invoices":{"one":"invoice","title":"client","fields":{"number":"numbered: INV-0001","client":"text!","amount":"number"}}}
```

"numbered:" and the first number, as it should look. What stands before the digits is the lead, the digits say how long a number is and
where they start (`numbered: 1000` starts at 1000). `YYYY` in the lead is the year a record was added in, and each year starts again:
`numbered: YYYY/001`. A table numbers its records once, and nothing sets the field: a form leaves it out, and what a script or the
Agent gives for it does not count.

The page reads it as any text: `r.number` is "INV-0001", and "" until the record has one. `table.reason(r, "number")` says why it has none.
Mini calls a record by it: "INV-0042 Harbor Coffee" in search, links, Discuss, reminders and its own windows, and the Agent finds the
record by the number alone.

## Rules

* **A number is given once.** A record that is removed takes its number with it. The next one goes on after the highest that was ever given.
* **It stays.** Changing the record, or going back to how it was, changes no number. A copy of a record gets one of its own.
* **Records that were there before** the table had numbers get theirs in the order they were added.
* **Examples have none.** They go when the first real record comes.
* **A number is no change.** Nobody is told "changed since you looked" because Mini gave a number.

## One person's records

The number is a mark in the record (`~:no`), as the other things Mini keeps beside the fields (builder-updates.md). How far each lead got is
in the app's storage under `app:numbers`, so that a number is not used again after the last record is removed. An add in the page has its
number at once. What the Agent, a job or an import adds while the app is closed gets it as it is written.

## Shared records (sdk/js/src/teamNumbers.ts)

A counter that everybody raises would not do: a person who may only add cannot change an entry of somebody else's. So each number is an
entry of its own, in a room beside the table's (`<app>.n-<table>`), and whoever writes the entry first has the number.

1. The app of whoever added the record waits until the record itself is in the workspace. Without a connection there is no number yet.
2. It reads the numbers that are taken, and asks for the next free ones: `set n-INV_19_-42 { r: <record> }`, only where nothing is there
   (`ifSeq: 0`). The Portal says yes to one and no to the other. Whoever got a no asks for the next.
3. It reads the room again. A record that two devices asked for has two entries: the earlier one is its number, on every device, and the
   other is let go.
4. The number goes into the record, against what the record was, so that it never undoes what somebody typed in the meantime.

Somebody else's record without a number (they closed Mini right after adding, or a job added it) gets one after some seconds from anyone
who may change it. A record that lost its number, because it was put back to how it was before, gets the same one: its entry is still there.

**Private records that are shared** keep the number they had where it is free in the team, and get the next one where it is not.

**The room holds 2,000 entries.** Over 1,500, somebody who may change everything takes the oldest ones away, and one entry says up to where
all are taken (`low-…`).

## Not there

* No gap is filled: an invoice that is removed leaves one. Some countries want invoices without gaps, and this is not made for that.
* A number is not chosen or changed by hand, and the first one is said in the app, not in a setting.
* What a job or the Agent adds to shared records has its number a moment later, or when somebody next opens the app.
