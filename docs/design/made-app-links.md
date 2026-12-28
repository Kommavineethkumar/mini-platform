# Apps made in Builder and Mini's own apps

A team makes an app in Builder, shares its records, and works on them from Mini's own apps too. Nobody writes code for it: it comes with
`mini.table`. An app added before this has it after it is changed and published again.

## What is there

| Mini's app | What a team does | Who keeps both sides the same |
| --- | --- | --- |
| Board | A record becomes a task. Its status and the task's column say the same | Mini, for whoever changed one of them |
| Schedule | A record's dates stand on the calendar, and are moved there | Schedule asks Mini to set the record |
| Canvas, Notes | A card that shows the record as it is now | The card only shows; its status is set through Mini |
| Inbox | A comment that names someone, a record handed over and an ask for approval are answered there | Mini writes the answer beside the record |
| Team rules, Agent | A rule starts with a record or changes one; the Agent reads what everyone reads | The person whose work set the rule off |

## Where it is kept

The app's own rooms in the workspace (`sdk/js/src/teamRecords.ts`): `<key>.t-<table>` for records, `<key>.comments`, and `<key>.links` for
what Mini's apps know of a record (`sdk/types/recordLinks.ts`): `task:<table>:<id>` and `approval:<table>:<id>`. The Board keeps its side in
`board.work`, as for anything else a task was made of. Everyone who may change the records may write these, so each reader checks an entry
as someone else's word.

`<key>` and what a table keeps come from the app's own list action (`x-record`, read by `sdk/js/src/madeRecords.ts`).

## The rules

- **As the person.** A record is only ever changed as somebody who may change it, through `ui/shell/src/state/madeRecords.ts`: the table has
  to have the field, the value has to be of its kind, and a teammate's change in between is kept. A frame asks for it with `shared.set`,
  which is for Mini's own apps only.
- **Once.** The Mini of whoever did something does the rest of it. Others only hear of the result.
- **Never in a circle.** A side is changed only while the two do not `agree`. A team with more options than columns keeps its finer word.
- **The record is the workspace's, a project is not.** A task on a project's board is told of by the record's own name and its column,
  never by the task's title or who has it.
- **A no stays a no.** When the Board asks for a review first, the record keeps what the person said, and Mini says why the task did not move.
- **Looking changes nothing.** A record on show catches up with a task that no Mini moved (an agent, a phone); its own status stays.

## Asked and answered in the inbox

All of it runs on what Mini has: the record's own discussion (`collaboration-framework.md`), always the workspace's, also with the app open in a
project. The Mini of whoever did something writes it (`ui/shell/src/state/recordLinksOpen.ts` hears of it), so a private record never gets there.

**A comment is one conversation** (`recordTalk.ts`). "@Ben can you check this?" goes into the record's discussion as a mention, which is what the inbox
shows and answers. What is said in the discussion stands with the record's comments as that person's, word for word. A comment that names nobody goes
along once there is a discussion, and starts none. Nothing is there twice: a comment keeps its id as the message's `clientId` (`rcm-…`), and a message
keeps its id as the comment's (`m-…`). Taking either back takes back both; a corrected message corrects the comment. A name two people share tells
nobody, and Mini says so.

**Approval** (`recordApproval.ts`) is Mini's "Ask for a look". Only the people asked count. One of them who wants changes comes first; it is approved once
all of them said so, or when the ask is closed and those who answered did; ended with no answer, nothing is said of it any more. The words they wrote with
it stand beside "Needs changes". A table with an option for it (`approvalValue`) gets that too, from the press and never from looking. Whoever asked hears
of the answer in the discussion, and so in their inbox. Someone who may only look can answer: the Mini of whoever asked writes that down.

**Taken in the inbox.** "I have this" stands with the comments. A text field for who has the record (owner, assignee, taken by…) gets their name when it is empty
or still has the name of whoever handed it over. Somebody else's name stays.

Not brought along: what an agent wrote for somebody, and what was written where no Mini with this ran (a phone, an older Mini), though an approval is caught
up when the record is next on show. Asking again does not set the record's own field back.

## What the app answers

`apps/builder/src/core/app/madeLinks.ts` adds two actions that only read: `<ns>.dates.list.v1` (developer/dates-items.md) when a table has
dates, with the way to move each, and `<ns>.linked.items.v1` (developer/linked-items.md) when the records can be shared.
