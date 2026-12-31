# Builder: look after many records at once

A made app shows its records the way its owner asked for. Putting 40 of them right (another stage, a new owner, a stale list to
delete, the same customer three times) is not what such a screen is for, and nobody thinks of asking for it before they need it. So
Mini's own **Records** window (`builder-app-import.md`) has it, the same in every app that keeps records: "Open the table".

| Part | Where |
| --- | --- |
| What an act comes to: search, sort, change, delete, the same one twice | `apps/builder/src/core/app/bulk.ts` (no screen, no saving) |
| The two screens | `core/app/bulkPanel.ts` |
| The window, the saving, the one Undo | `core/app/recordsPanel.ts` |
| Many at once over what is stored by then | `batch` in `core/app/saving.ts` |

## From the app's own list

A list with search has **Select several** beside it: every finder (`core/app/everyday.ts`) and every list of the ready-made apps, with
nothing to write for the model that makes the app. `mini.several(table)` (`recordsPanel.ts`) gives the button, `look(records)` tells it
what the list shows. It is there when that is more than one record and the person may change or delete at least one; examples do not count.

It opens the same table with just what the list shows, in the list's order, so that what was found there does not have to be found again.
"Show all 40" brings the rest. Another table and the same one twice are not offered there, because they are not about this list, and
**Done** goes back to the button. The window and its one Undo are the same from both ways in.

## On the screen

- **The table.** One table at a time, a search over every field (as shown and as kept, without accents, words in any order), a press on
  a column to sort. A row is ticked by a press, a run with Shift, all that match in the head; by keyboard with the arrows, Space, Shift
  and ⌘A. What can be done shows only while rows are ticked: **Change a field**, **Hand over**, **Archive**, **Delete**. Ticks stay when the search changes, and
  the line says how many of them are out of sight, because an act is for all of them.
- **Filter**: up to three conditions, and all of them hold. A choice, a link or a yes or no *is* or *is not* something; a number is *at least*, *at most*
  or exactly; a day is *on*, *before*, *after*, *in the last* or *in the next* so many days; a text *has* words or not; and any of them can be empty. So can
  be asked what is no field of the app: when a record was added, when it last changed and, where people share, who added it. A condition that is not filled in
  yet hides nothing. The line under it says "3 of 40 deals", and what is ticked, printed and copied follows. The filter and the column the table is sorted by
  are there again the next time, on this computer, until they are taken off. From the app's own list there is none: that list was narrowed down already.
- **One value** is changed where it stands, as in a spreadsheet: press it twice, or Enter on its row. Enter saves and goes down a row, Tab
  saves and goes to the next field, Escape leaves it as it was, and a press anywhere else saves too. What is typed is saved while the
  person goes on, so typing down a column never waits. A value that does not fit is said under the box, which stays open; so is one that
  somebody else changed while it was open, and a second Enter puts the person's own in its place. Each value is an act with its Undo. What works
  itself out, a file and a record of another app are not changed here, and pressing one twice says so.
- **Change a field.** A field, a value, "Change 40 leads". An empty value says "Empty it in 40 leads". Not offered: a file, a kind of
  field this window does not know (it is shown, never written), and a field no two may share while more than one is ticked.
- **Delete** first says what it changes elsewhere: which records stay with their link empty, and that a record another one must have
  (`link!`) stays, as with Mini's Agent. [How they are linked](builder-app-ties.md) shows that for the whole app.
- **Archive** takes them out of the app's lists, and **Archived (12)** shows those apart, to bring back or delete
  (`builder-app-archive.md`).
- **Hand over**, while the records are shared and there is a teammate to hand to. The person picks who, and the field their name goes
  in (one like Owner or Assignee is offered, "No field" is a choice). The name is put in as one act with its Undo; then the window
  closes and Mini's own "Hand to a teammate" opens on the first record, with a note about the others. Nothing is sent before the person
  presses there.
- **Find the same one twice.** The same email address, phone number (its last nine digits) or name, without case, accents and spaces;
  then names that are almost the same ("Acme Ltd" and "Acme"), which the screen says to look at closely. One group at a time, side by
  side, up to five. The one with most in it is on top. Where they differ every value is a choice, the first one's to begin with (long
  text and lists can keep both), empty fields are filled from the others, and what is not chosen is crossed out. Nothing is made one
  without a press. "Leave them" is remembered on this computer, and "Show the ones you left" brings them back. Two to five ticked rows
  can be made one the same way ("Join into one…").

What comes of two records together is held against the table's "checks": the start of one with the end of another is said and not
saved, while what one of them had for long is no reason to refuse.

**What pointed at a record that was joined into another** finds the one that stays, also when it was written with no connection after the two were joined. Links in the app's own tables are changed with it.
What the app cannot change (a link from another app, a comment, a link someone kept) still holds the old id, so the record that stays
notes the ids it took in under `~:joined` (`core/app/joined.ts`, at most 60). Opening an old id, the talk about it and a link from
another app go by that note. Rows other apps read carry it as `_was`. Undo takes the note back, so each record has its own again.
So do a saved view that shows one linked record, a meeting that goes through both (it is gone through once, with what was decided about
either), what a person chose to be reminded of, and comments that are open as it happens: what somebody was writing goes along. None of
these is written over, so Undo reaches them too. What Mini keeps beside the fields of the ones that go, such as labels, is taken over;
what says where one record stands (its place, its number, that it was put away) goes with that record.
The task it had on the Board is found from the one that stays, where that has none itself.

Every act is one Undo in the note at the top, until the app is closed. Once it is taken back, the one before it stands there, up to 20 acts
or 20,000 records back. ⌘Z (Ctrl+Z) in the table does the same, and the keyboard stays on its row.

**Copy** (⌘C or Ctrl+C with rows ticked, or **Copy them** in "Print or save") puts them on the clipboard as cells with the names of the columns, for a
mail or a sheet. No text in them runs as a formula.

**Print or save** (`builder-app-take-out.md`) takes what the table shows: the ticked records, those that match the search, or all, in the
order they stand in.

## Rules it keeps

  The same name under another record of a needed link (`customer: "link!: customers"`) is another record: each customer can have a "Team plan".
- The checks are `recordTools.make`: a value that is no good is said before anything is saved; a record it would not fit is left and
  counted.
- **Nothing stale is written back.** An act is worked out from the records as they are when it is pressed, and changes only its own
  field. Before each part is saved the queue looks at what is stored: a field another window changed a moment ago stays, a record it
  removed does not come back. Shared records go out with the record they started from, and the Portal merges the fields. Undo puts back
  only the fields the act changed, and only where nobody changed that field again.
- The same-one-twice screen is drawn again when one of its records changes, and a press on what is no longer true is refused.
- **Only who may change every record of a group can make it one**, those that link to the others included, by the Portal's word where
  records are shared. Anyone else sees the comparison with the reason, and no button to press.
- While records are shared the acts need a connection and a role that may change them; else the table can only be looked at.
- Where a person may only add, an act is for the ticked records they added. The number on its button is of those, and the line says how
  many of the ticked ones stay as they are. Links to what they delete are emptied in their own records, and left in those of others.

## Size and speed

The window is still one file beside the page (`ui/records.js`), loaded 3 seconds after the app is up: 74 KB instead of 51, 29 instead
of 20 packed. The app's own page grows by under 1 KB.

Measured with 20,000 records of eight fields in WebKit, with the computer busy with other work
(load 25 to 30 on 4 cores): open the table 0.2 s, a letter in the search 30 to 70 ms (the first up to 0.3 s, when nothing is prepared
yet), sort 0.2 to 0.4 s, the groups of the same one twice 0.1 to 0.3 s, a scroll's new rows 40 ms. Without a page, on the same
computer when calmer: 3 ms a search, 22 ms a sort, 50 ms the groups. To change all 20,000 takes a debug host about 15 s, and the window
says so meanwhile.

Only the rows in sight are drawn. The searched text is prepared in the background after the table opens and kept per record, so a
change prepares one again, not all.
