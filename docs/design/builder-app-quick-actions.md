# Quick actions on a made app's record

The two or three things people do most with a record, one press away where the record stands: in a row, on a card, on the record's own
page, in Mini's window for a record, on the "Yours" page and in the launcher. Code: `apps/builder/src/core/app/quickActs.ts`.

## What is offered

Mini reads it from the table's declaration as the app is built (`quickPlans`), so nobody sets anything up.

| Action | When it is there | What it saves |
| --- | --- | --- |
| The next step, in the app's own word ("Talking", "Ordered") | The table has a status, and the record is not at its end | That word |
| The end ("Done") | Beside the next step while the status has fewer than five words; or for a yes or no called done, paid, fixed; or a day called returned, finished | The word, yes, or today |
| A yes with its no ("Approved", "Sent back") | The next step is somebody's answer | The word |
| Take it | Nobody has it yet, the records are shared, and the person's name is known | Their name |
| Tomorrow | The day it is due is today or past, and it is the person's own or nobody's | The day after today, with the time it had |

- Side tracks ("Lost", "Waiting", "Cancelled") are never the next step. They stay in the record's own choice.
- A yes or a no is offered only to the person who is to answer, where the app says who, and never to the one who asked. This keeps the
  buttons short. It is no lock: who may change what is decided by the app's sharing, as for every other change.
- Nothing is offered on a line of a log, or for a status that only says what somebody is (a member that is a "Member").
- Nothing is offered once a record is finished, or to somebody who can only look.
- Days of the thing itself (it renews, expires or is delivered) are not moved.
- Apps in the 19 languages of [Apps in every language](builder-app-languages.md) have them too. As an app is built, each word of a
  status and each field's name or label is read as the English word that means the same (`core/app/quickTongue.ts`), so the rules above
  hold in every language, and a button says the app's own word. A word that is in no list is a step on the way. An app in a language
  without a list has none.

## How it looks

The first action has its word on it. A second one is a sign with its name as a tooltip and for screen readers. A row has at most two, a
record's own page and window three, all in words. Putting something off is quiet, since it is the lesser choice. On a touch screen
each is 44 pixels.

Every press changes the record in place and says so with Undo, which leaves alone what a teammate changed since. Two presses in one
go count once. When the pressed button is gone afterwards, the keyboard stays at that record.

## Where it comes from

- Ready-made apps (only those with something to offer carry the code, `press` in `core/ready/compose.ts`): `row`, `drawBoard` and `drawRecord` in `core/ready/app.txt`. An app with next steps of its own on the record's page
  (`acts`) keeps those, and gets only the other actions.
- New apps: the build prompt has each row and card end with `mini.quick("leads", lead)` (`core/app/everyday.ts`). Options:
  `most`, `skip`, `words`, `change(id, values)` for an app that changes more with it, and `said(text, undo)` to say it elsewhere.
- Mini's window for a record (`openRecord.ts`), the "Yours" page (`yours.ts`) and the launcher (`launch.ts`) use the same plan. In the
  launcher they come right after Open in the record's Actions, once the person has pressed "Look in" the app. A shared record asks once more
  there before it changes, as every change from outside the app does. The launcher does not know who is at the keyboard, so "Take it" and
  answers that wait for one person are not there. The launcher itself speaks English, around the app's own words.

Apps made earlier get the actions in Mini's own places the next time they are packaged, and in their own rows when they are changed.
