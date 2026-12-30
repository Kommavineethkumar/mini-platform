# Builder: order by hand, and pins, in made apps

The most important customer first, the morning's jobs in the order the van drives them: no date or number says that. In an app made in
Builder people can put the records in an order of their own and pin a few to the top. Where the records are shared, it is the team's
order: everyone who opens the app sees the same.

## What a person sees

- **By hand** among the ways to sort. In a ready-made app it is a button beside the search, from three records on.
- With it on, each row has a handle. Drag it, press it for a menu (Pin to the top, Move up, Move down, Move to the top, Move to the
  bottom), or use the arrow keys on it. A short notice says where it went, with **Undo**. Several steps with the keys are one Undo.
- Pinned records stand first, with a pin before the name, however the list is sorted. A list in groups has them in a group **Pinned**.
- A record's own window or page has **Pin** too, so pinning needs no handles.
- As soon as somebody has moved one, the list opens in that order for everyone who has not picked another. Who has keeps theirs.
- A new record comes above those nobody has moved. One moved to the very top stays above it.
- Who may only look sees the order and the pins, and no handles. Who may change a record may move and pin it.
- "Who changed what" says "Moved in the order the team gave by hand" and "Pinned to the top".

## How it works

`core/app/hand.ts` has all of it. `handKeeper` is `mini.hand(table)` in the page (records.ts); the rest are parts for Mini's blocks.

- The place is kept **in the record**, as a text under `~:at`, and the pin under `~:pin`. No field can have such a name, the app's code
  does not get to see them, and they go where the record goes: to the team, to a workspace's copy, out and back in with Undo.
- The place sorts as text. A record moved between two gets a text between theirs, so **a move writes that one record**. Two people who
  move different ones at once both have what they wanted. If they move the same one, the first stays, and nobody is asked about it
  (`PLACED` in sdk/js/src/teamJoin.ts), because it is not worth a question. Nor is it news, and it keeps no record that somebody else removed.
- One that nobody has moved goes by when it was added, the newest first, worked out and not written. So turning the order on writes nothing.
- Two who put different records in the same place at once: a letter by chance after the text keeps the two apart.
- Its neighbour is looked up in the whole table, also where a search hides it.
- `updatedAt` stays as it was, so no "last changed" list moves with it.
- `miniInOrder` sorts, `miniDress` puts the pins and handles on rows that are drawn, `miniPut` is the menu. `finder` and `longList`
  (everyday.ts) do it for every app that uses them; `savedViews` (views.ts) does it for the lists of ready-made apps.

An app made earlier gets it when it is published or updated again. A ready-made app taken earlier is offered it among what is new in
that app (`hand` in ready/since.ts). A list that is drawn without `finder` and `longList` has no handles.
The lanes of a board and a calendar go by the order of the records they are given; cards are not dragged up and down within a lane.
