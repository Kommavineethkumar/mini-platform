# Apps made in Builder and Mini's own apps

A team makes an app in Builder, shares its records, and works on them from Mini's own apps too. Nobody writes code for it: it comes with
`mini.table`. An app added before this has it after it is changed and published again.

## What is there

| Mini's app | What a team does | Who keeps both sides the same |
| --- | --- | --- |
| Board | A record becomes a task. Its status and the task's column say the same | Mini, for whoever changed one of them |
| Schedule | A record's dates stand on the calendar, and are moved there | Schedule asks Mini to set the record |
| Canvas, Notes | A card that shows the record as it is now, and sets its status | Nothing to keep the same: the card is read each time, and its status is set through Mini |
| Notes | A note names a record in a sentence, and the record lists the notes that mention it | Nothing to keep the same: the link is in the note's text, and the list is made when somebody looks |
| Reminders | Whoever a record is for hears when it is due, once ([made-app-due-dates](made-app-due-dates.md)) | The Mini of the person who hears |
| Inbox | A comment that names someone, a record handed over and an ask for approval are answered there | Mini writes the answer beside the record |
| Team rules, Agent | A rule starts with a record or changes one; the Agent reads what everyone reads | The person whose work set the rule off |

Two apps the team made work together by a team rule as well: a sale in one lowers the stock in the other
([team-rules.md](team-rules.md), "One made app reacts to another").

## Where it is kept

The app's own rooms in the workspace (`sdk/js/src/teamRecords.ts`): `<key>.t-<table>` for records, `<key>.comments`, and `<key>.links` for
what Mini's apps know of a record (`sdk/types/recordLinks.ts`): `task:<table>:<id>` and `approval:<table>:<id>`. The Board keeps its side in
`board.work`, as for anything else a task was made of. Everyone who may change the records may write these, so each reader checks an entry
as someone else's word.

`<key>.forms` and `<key>.requests` belong to request forms ([request-forms.md](request-forms.md)).

`<key>` and what a table keeps come from the app's own list action (`x-record`, read by `sdk/js/src/madeRecords.ts`).

## Dates on the team's Schedule

"Dates from your apps" is a person's own pick, in Labs. For the team there is one more way, in the same dialog and without the switch.

- **Who puts them there.** Schedule's own room `schedule-dates` has one entry for each app, `{ v: 1, by, at }`. Whoever may write in the
  schedule puts it there or takes it away. The room is opened only where the workspace has an app with shared records that have dates,
  and until there is an entry nobody sees anything new. Each person can hide an app for themselves (`schedule:dates-hidden`, on the device).
- **How they are read.** `<ns>.dates.list.v1` with `{ from, to, shared: true }`, so a teammate who never opened the app sees them. An
  app that both the person and the team picked shows each date once, the team's.
- **Whose they are.** Home ("Your work across workspaces") asks with `me: { id, name }` as well. A record says `yours` when the asker's name is
  in its field for that ("Taken by", "Owner"), and where its table has no such field, when they added it.
- **How they stay fresh.** The bridge tells Mini's own frames `records.changed` with `{ app, table }` when a `<key>.t-<table>` room
  changed, nothing more. Schedule reads that app again, and also when it comes back into view and every five minutes while open.
- **How one is moved.** Drag it in the week or the day, Alt and an arrow, or "Move to…" in its menu (the only way in the month, where nothing
  is dragged). Schedule shows it there at once and asks `shared.set` with what the fields said before (`standsAt`). A refusal puts it
  back and says why. Undo sets back what was there. Someone who may not write is offered none of it.

`apps/schedule/src/useAppDates.ts` reads and moves, `appDates.ts` checks what an app answers. Tests: `apps/schedule/test/team-dates.ui.test.tsx`,
`app-dates.test.ts`.

## The rules

- **As the person.** A record is only ever changed as somebody who may change it, through `ui/shell/src/state/madeRecords.ts`: the table has
  to have the field, the value has to be of its kind, and a teammate's change in between is kept. A frame asks for it with `shared.set`,
  which is for Mini's own apps only.
- **As the app would.** The app says beside its fields what fits them, what a new record starts with and what an option was called before
  (`x-record.says`, read by `sdk/types/recordSays.ts`). Schedule, the Board, team rules and Tables are refused what the app's own form
  refuses, in its words, and a record they add starts as the form does. An Undo may put back what no longer fits. Finishing repeating
  work from any of them makes the next one.
- **Once.** The Mini of whoever did something does the rest of it. Others only hear of the result.
- **Never in a circle.** A side is changed only while the two do not `agree`. A team with more options than columns keeps its finer word.
- **Who touched nothing changes nothing.** A phone, an agent or an older Mini sets one side and leaves the other, so the two can differ for a
  while. `task:<table>:<id>` keeps what the record's own status was when they were last brought together (`says`), so new words on the
  task or a new date on the record undo nothing that a teammate said in between.
- **The record is the workspace's, a project is not.** A task on a project's board is told of by the record's own name and its column,
  never by the task's title or who has it.
- **A no stays a no.** When the Board asks for a review first, the record keeps what the person said, and Mini says why the task did not move.
- **Looking changes nothing.** A record on show catches up with a task that no Mini moved (an agent, a phone); its own status stays.

## A record on a Board task

- "Add to the Board" opens the Board with the record, and the person picks a task or makes one. "Link something…" on a task finds a record
  by its name. A record that is on a task of that board already leads to that task. So does one a teammate
  puts on a task while the dialog is open.
- The task shows the record's name and status as the app says them now, and opens it. A record that is gone says so, and the task stays.
  From a copy on this device, or with no answer, it shows as it was added.
- **One task goes with a record.** A record can be on more tasks, and those only show it. When the first is deleted, or the record is taken
  off it, the next one goes with it.
- **Two records made one.** The one that stays goes with the task of the other, unless it has its own, and that task, a card or a
  link of the other shows it (the task: in an app published since it answers for both). Undo gives each its own task again. What was asked of the one that went stays open:
  each ask keeps its own entry, and the record that stays is read with all of them (`asOne`). An ask that is open comes first, so it is approved once every one is,
  and "Answer…" opens the discussion it was asked in. An ask is dropped only when its record is removed. Whoever hears what is new on the one that went goes on with the one that stays.
- A task that was there before works the same: the record is linked, and from then on the two follow each other.
- Someone who may only look sees and opens the record. A link they make is only theirs, and moves nothing.
- What the app does by itself at a stage (`builder-app-records.md`, "What happens by itself") goes along with the same change, as the person, and the app says why
  and offers Undo. Moving straight back takes it away again. A value that the table's `checks` would refuse is left out.
- A record that comes back (`builder-app-records.md`, "Work that comes back") and is finished by its task makes the next record, in the team's app only.
  The task stays with the finished one. Moving the task back opens that one again.
- A Mini that does not know `from: "made"` does not show the link, and leaves it as it is.

## Cards on a board and in a note

Mini's window reads the records for Canvas and Notes, as the person who looks (`ui/shell/src/state/recordCards.ts`, `sdk/types/recordCard.ts`):
`shared.look` for the ones on show, `shared.find` for a search by words, and `shared.onRecords` when one changed. No app was given a new
permission for it, and a teammate who may not read a record is told only that.

- **What it is called.** The record's name, and what it is about where it has one such field: "Ben, ThinkPad" for a loan, "Team plan, Alder Books" for a renewal. Either word finds it. Schedule says it the same way.
- **What is kept.** The link, and the name the person chose it by. Dates, status and people are never written on the board or in the note. On
  a project's board, or in a project's note, the picker writes "A record in Sales": not everyone in a project is in the workspace.
- **When it can't be read.** Out of reach keeps what this window last knew and says so ("Was New. Can't be read now"). No longer shared
  drops it. A record or an app that is gone says that, with the name from the link.
- **Its status** is changed by whoever may change the record, with Undo. The card sends the status it showed, so what a teammate set in
  between stays, and the card then shows theirs.
- **Canvas** keeps it as one more kind of live card ([canvas-things](canvas-things.md)), so it is in Labs with them (`labsThings`).
- **Notes** (`apps/notes/src/teamrecords/`) draws a line that is only a link to a record as its card, in Preview. The text stays a link, so an
  export, a print and an older Notes have an ordinary one. This needs no switch, since looking writes nothing. "Record from a team app" in
  the "/" menu comes with that menu (`labsQuickInsert`), in a team's workspace.
- **Creative** (`apps/creative/src/cardRecord.ts`, `RecordBlock.tsx`) draws it under the words of a card: on the board, on screen, in Full view, in
  Card details and in "Present a board". Which record it is and what its app is called are kept, and its name never is: the card's own words
  are "A record in Sales", and each person's Mini draws the record's name in their place. Words somebody writes instead stay, with the
  name under them. It comes from "Bring in from other apps…", `Records`, or as a pasted link. This needs no switch.

Apps that draw records share how they keep them as they are now: `@mini/sdk/recordWatch` (`sdk/js/src/recordWatch.ts`) asks for the ones on show,
asks again when one changed, once a minute and when the team is in reach again, changes a status with Undo, and tells only what draws that
record. What it says after a change goes when a teammate gave the record another status since.

## A record in a sentence, and the notes that mention it

**In the note.** After "[[" the menu lists the team's records under the notes, and the chosen one goes in as an ordinary named link right there.
Preview draws a link among other words as a small button with the name the record has now, read as the reader (`shared.look`, as for a card).
Someone who may not see it reads the words of the link: its name, or "A record in Sales" where not everyone may see it.

**Beside the record.** "Linked items" in the record's top bar has "Notes that mention it": the person's own notes and the team's, and the project's
when the record is looked at from one. "Write a note about it" starts a note of their own with the link in it.

- **Who reads what.** Mini's window reads the team's notes as the person, each time (`ui/shell/src/state/recordNotes.ts`), and hands Notes the name and
  the links of each (`mentionEntry` in `sdk/types/recordMentions.ts`). `notes.record.mentions.v1` adds the person's own and answers Mini's window alone. A note they
  may not open is not counted either.
- **The made app hears nothing of it**: not a name, not how many. Nothing is written to its rooms, so taking a link out of a note is all it takes.
- **When the notes can't be read** the list has what this computer had, and says that some may be missing.
- **Not here:** records nobody else shares (they have no address), and notes of a project other than the one the record is looked at from.

## Asked and answered in the inbox

All of it runs on what Mini has: the record's own discussion (`collaboration-framework.md`), always the workspace's, also with the app open in a
project. The Mini of whoever did something writes it (`ui/shell/src/state/recordLinksOpen.ts` hears of it), so a private record never gets there.

**A comment is one conversation** (`recordTalk.ts`). "@Ben can you check this?" goes into the record's discussion as a mention, which is what the inbox
shows and answers. What is said in the discussion stands with the record's comments as that person's, word for word. A comment that names nobody goes
along once there is a discussion, and starts none. Nothing is there twice: a comment keeps its id as the message's `clientId` (`rcm-…`), and a message
keeps its id as the comment's (`m-…`). Taking either back takes back both, and so does changing its words. The message's `clientId` ends with the name of the app's rooms, so the Mini of a teammate who does not have the app can still put
their answer with the comments, once it has seen that the comment stands there about this record. **Reply** under a comment is a reply to that message, which puts it in the inbox of whoever
is answered with nobody named; where the comment was in the app alone, the message begins with their name instead. A reply in the inbox stands under the
comment it answers. A name two people share tells
nobody, and Mini says so.

**Where some of the workspace cannot see the app's records** ("Who can do what", builder-team-data.md) no comment goes into a discussion, since
everyone in the workspace can open those. Whoever a comment names or answers gets it as a direct message with a link to the record
(`recordDirect.ts`), if they can see the record themselves; otherwise whoever wrote it reads that they were not told. What is answered to that
message stays between the two. Taking the comment back, or changing its words, does the same to the message while the window it was sent from is open.

**Named in a note** (`recordNames.ts`). "@Ben to send the price" in a long text of a shared record tells Ben as a comment would: the line he is
named in goes into the record's discussion with his mention, or to him directly where some of the workspace cannot see these records, and then only
if he can. It is not brought back as a comment, since the note says it already. The Mini of whoever wrote it waits a few seconds, until the name is
written out, and then asks the Portal what the record said before (`…/past`):
The words for one person carry no other name with "@", since the Portal tells whoever such a word names. `tools/e2e/made-app-names.e2e.mjs` tries it with a Portal, Mini's window
and two teammates.

- **Once.** Only somebody named more often than before, in a line that never stood in the record, is told. Saving the text again, correcting the line,
  moving it to another field or putting it back tells nobody. A message's `clientId` (`rnm-…`) is made of when the change began, the record and the
  person, so a second window or computer sends the same message. More names added within the same change tell nobody a second time.
- **Not what nobody wrote.** More than ten records at once, examples, the next record of a series, records from before they were shared, one put
  back, one of two joined, and what a team's rule wrote tell nobody.
- **Later.** What is still to be told is kept on the device for a day, and is done when Mini has the team again. On a Portal that keeps nothing of
  what a record was, only a record its writer just added tells anybody.
- **As they chose.** The notice counts as the app's, so "Nothing" in what an app may send keeps it back like any other. Nobody is told of
  themselves, and a name two people share tells nobody, and Mini says so.

**Approval** (`recordApproval.ts`) is Mini's "Ask for a look". Only the people asked count. One of them who wants changes comes first; it is approved once
all of them said so, or when the ask is closed and those who answered did; ended with no answer, nothing is said of it any more. With "One yes is enough",
which the form offers once two are picked, the first yes approves it, also after somebody wanted changes, and the Mini of whoever asked closes the
question. The words they wrote with it stand beside "Needs changes". "Needs changes…" in an inbox row asks what should change at once, which can be left empty. A table with an option for it (`approvalValue`) gets that too, from the press and
never from looking; asked again it goes back to its option for waiting, or to its first one when it still said the old answer. Whoever asked hears of the
answer in the discussion, and so in their inbox. An answer of someone who may only look counts: the Mini of whoever asked writes that down.

- **Person by person.** The entry has everyone who was asked (`people`), with what each said, when, and for changes in which words; `from` and `ask` say
  whose question it is. The app shows one row for each above the comments of the record (`sdk/js/src/approvalView.ts`, `teamBar.ts`), Mini's window of a
  record the same lines, and `mini.links` gives them to the app as `people`, `lines`, `yours` and `changed`. An entry an older Mini wrote has only the last
  word, and reads as it did. An older Mini reads a newer entry as the kind it knows.
- **What waits.** "2 to approve" in the line above the app lists what waits for the person using it, then what they asked for and is still open. With
  nothing to answer the button says "1 approval open", and it is gone when there is nothing.
- **Answering is never done in the app.** The line and the app's own code share one page, so "Answer…" (`shared.ask` with `act: "answer"`) opens the
  record's discussion in Mini's own window at the question, as the inbox does. Whoever asked gets "Remind who was asked…" there.
- **Changed since.** With each yes stands a mark of what the record said then (`markOf`), without the fields for its status and its approval. When the
  record says something else now, "It was changed since." is under that yes. It takes nothing back: whoever asked can ask again. A record that was
  changed before anybody's Mini wrote the yes down counts as changed.

**Taken in the inbox.** "I have this" stands with the comments. A text field for who has the record (owner, assignee, taken by…) gets their name when it is empty
or still has the name of whoever handed it over. Somebody else's name stays.

**How much an app sends** is each person's own choice, for each app and organisation, kept on their computer (`ui/shell/src/state/inboxApps.ts`; the rules
are in `inboxAppsLogic.ts`). It is made in one window, opened from a row's "…", the app's menu, the command bar and Settings > Notifications.

- *Only what is for you*, what it is when nothing was chosen: mentions, answers, what was handed over and what needs a yes. The Portal's rows, as always.
- *Everything*: also each comment, and what teammates add. Mini makes these rows itself (`inboxAppsAll.ts`) from the shared records and comments the person can
  read, from the moment they chose it, for two weeks each and only while the app is shared. What the Portal told already is not told twice, one person's many additions in a row are one line, and
  "read" is kept on the computer. They need no answer, so they never count as waiting.
- *Nothing*: unread rows wait under Muted at the end of the inbox, uncounted, and come back with another choice. Nothing is deleted, and the sender is not told.

**One record somebody wants to hear about.** "Tell me what is new" on a shared record of an app made in Builder also brings what teammates do to it to the
person's inbox (`ui/shell/src/state/recordFollows.ts`; the rules are in `recordFollowLogic.ts`). The button is in the record's discussion and under the faces in the
pane's header; the same words are in the pane's menu, the command bar (also found by "follow" and "watch") and the app's own line of comments (`shared.ask` with
`follow`). It ends the same ways, from a row's "…" in the inbox, and in Settings > Notifications, which lists the records.

- **What comes.** Which fields a teammate changed and what they hold now ("Status: Won; Due date: 5 Jan 2027"), what is said of the record, that it was removed
  and that it was put back, from the moment of the choice and for two weeks each. A long text, a file or a link is only named. One's own changes never come.
  Somebody who types on makes one row; another field makes it new again. The rows need no answer, so they never count as waiting.
  Two changes that are both new stand in one row with what each of them did, a comment before a change.
- **Where it is read.** From what the Portal keeps of the record's changes (`…/past?id=`) and the shared comments, as the person: nothing they could not open in the
  app. A Portal that keeps no changes still says who changed it last, without the fields. A record is read again only when something was written to it.
- **Who can ask for it.** Everybody who can read the record: guests and viewers, who cannot comment, find it in the pane's menu and the command bar.
- **It ends by itself** when the Portal closes the record's room to the person, the app stops being shared, or they are no longer in the workspace: the choice
  and its rows go in every window, and it does not begin again when they are let back in. Whichever workspace is in front is all the same: Mini goes to the
  person's own when they are taken out of the one they were in. With Mini closed or offline it ends once the account is connected again. Being offline or signed out ends nothing. A removed record is let go of after two weeks.
- **Beside the app's choice.** With *Everything* a comment is told once. With *Nothing* the rows wait under Muted, and the person reads that when they press.
- **Where it is kept.** The core setting `inbox.follows`, on this computer, at most 50 records: the record's name, its app and what its table holds, so that it
  works from another workspace too, and the record's number at the Portal then, because a change that began before the choice can go on
  after it. No value of a record is kept, and nothing of the choice goes to the Portal or to teammates.

A new way for an app to tell somebody asks `appReaches(scope, app)` first, and needs no choice of its own.

Not brought along: what an agent wrote for somebody, and what was written where no Mini with this ran (a phone, an older Mini), though an approval is caught
up when the record is next on show.

## What the app answers

`apps/builder/src/core/app/madeLinks.ts` adds two actions that only read: `<ns>.dates.list.v1` (developer/dates-items.md) when a table has
dates, with the way to move each (a record that says it is "off" or "cancelled" has none, and one field for words like "until" gives a date with a time its end), and `<ns>.linked.items.v1` (developer/linked-items.md) when the records can be shared. The
Board may read the second too, for the records on its tasks. `live` in that answer says that the workspace itself was read: only then is a
key that is left out a record that is gone. `closed` says that whoever asks may not see these records: the task then says so, and keeps the
words everyone reads.

## Found from the launcher

A record is found by what it says and opens in its app, also with the app closed ([builder-app-surfaces.md](builder-app-surfaces.md), "Everywhere in Mini"). What each person finds is what the Portal gives them then.
Somebody who has not opened the shared records in that app yet is asked to first, and then the record opens.

## Team rules and the Agent

- **A rule** hears of a record from the Portal's own message about the room, compares it with what the record was, and runs in the Mini of whoever
  changed it. It adds with `addRecord` and changes with `setRecord` (`ui/shell/src/state/madeRecords.ts`), so what a table refuses from a
  person it refuses from a rule. A rule written before a field or an option got another name goes on: it is read by the names of today (`ruleNow`). Its writes carry a session of their own, which is how every Mini knows not to start from them
  ([team-rules.md](team-rules.md)).
- **The Agent** reads what the workspace has now, for a person who uses the shared records. It changes them with `<ns>.<table>.change-shared.v1`, or several
  with `change-many-shared.v1` ([builder-agent-records.md](builder-agent-records.md)), which the
  app's page answers, or one Mini opens out of sight, after the person says yes. The plain add and change say so in their description, so the
  Agent does not ask for an OK to something that will be refused. It is not offered `<ns>.dates.list.v1`: dates are for Schedule and the person.

## Where the team chose who can do what

A made app can say who may only look, add, or change its records (`sdk/js/src/teamRoles.ts`). Everything here asks the Portal as the person, so it holds without a check of its own.

- The Portal then tells a Mini that something was written in the app's room and leaves out what, since not everyone who hears of it may read it. The Mini of whoever wrote it asks for that (`ui/shell/src/state/heardOps.ts`) and goes on as usual, so tasks, rules and the inbox work the same.
- A change past what the person may do comes back as `not_yours`. Mini says so at once and does not try again. Where the change was only to follow another one, such as a task that was moved on the Board, the record stays as it is and the task stays where the person put it.
- Where not everyone in the workspace may see the records, what Mini writes for all of them to read says what a record is and not its name: "A request" in the task a rule adds, in a discussion and in a hand-over, "A record in Sales" in what a board, a note or a task keeps (`everyoneMaySee` in `ui/shell/src/state/madeRecords.ts`, `limited` on a card and on a found item). Who may see it still reads its name there, for that is read as the person.
- Somebody who may not see the app's records gets "closed" from the Portal: a card says that it can't be shown, and its dates are not on their Schedule.
