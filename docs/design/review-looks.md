# Asking teammates to look at a review (Reader, Labs)

Part of *Review notes on the page* (`labsReviewMarks`); code in `apps/reader/src/looks/`. It builds on
[reviewing a versioned PDF together](document-review.md): comments say what is wrong, this says who has read which revision and whether
it is fine. It is a note between teammates. It is not a signature, and no words on screen call it approval, signing or certification.

## What people see

**Before.** With a review open, whoever shared it (or may add a revision) has *Ask teammates to look…* in the review panel. Nobody else
sees anything. The dialog lists people Reader knows: the members the Portal lists for the project and its workspace, and people who wrote in
the review. No other names can be typed in. A day is optional. The dialog says who will see it: everyone in the project.

**During.** The panel has a section *Who has looked* above the comments:

* one line, "2 of 3 looked, 1 needs changes", and the day in words: "By Friday", "By today", "Overdue since Dec 20" (only while somebody
  has not answered);
* a row for each person asked: name, then "Looks good", "Needs changes" or "Has not looked yet", each with its own icon. Under *Needs changes*,
  the person's line, and *Show Ben's 2 comments*, which goes to the first of them;
* for whoever is asked (and any other teammate who may write): *Looks good* and *Needs changes…*, for the revision on screen. An answer can be
  changed or taken back;
* answers to earlier revisions, folded away: "For revision 1: Looks good";
* for the person who asked: *Change who is asked…* and *Close this round*.

How many comments are still open stands above them, for everyone ([review-tasks.md](review-tasks.md), "Finishing a comment"), and beside the
person's own answer: "3 comments are still open." *Looks good* goes through all the same: a comment may be left for the next revision.

**After.** When everybody asked says it looks good, the line says so and *Close this round* stands out. Pressing it is the only way a round
closes. A closed round shows "Closed by Asha" and how it stood, and the person may *Ask again…*.

**A new revision asks again.** An answer belongs to the revision it was given for. After revision 2, everyone asked "has not looked yet", and
the old answers are still there as "for revision 1". A closed round stays closed.

**The list.** Reader's start screen has *Reviews in this project*: title and the same words in short. What waits for me comes first (overdue,
then by day), then rounds I asked for, then the rest, newest first. Five rows, then *Show all*.

| Case | What is there |
|---|---|
| No review in the project | No list, and nothing is opened |
| Offline | What was last seen, "Not connected right now", no answer buttons |
| My answer not sent yet | "Not sent yet" on my row |
| May only look (viewer, guest) | The same words, no buttons. They are not in the dialog's list: they could not answer |
| Another project or workspace in front, or a personal copy | Nothing |
| Labs switch off, no team, presenting | Nothing, and nothing is opened or loaded |
| A teammate's Reader is older, or has the switch off | They see nothing. The dialog says where to turn it on |

## How it works

* One room for each project, `review-looks`, so that the list needs no room for each review. It holds no title, file name or
  comment: only review ids, people, a day, answers and the optional line. Opened with the panel of a review of the project in
  front, or with the start screen's list when the project has reviews.
* `ask:<person>:<review>` holds a round: people, day, whether it was closed. It counts when the writer the Portal recorded is the person in the
  id, and that person shared the review, added a revision, or manages the project (the Portal's member lists, asked for only when needed).
  The newest one counts, so a manager can close or change a round someone else began.
* `answer:<person>:<review>` holds one person's answers, one for each revision, with the revision's fingerprint. It counts only when that
  person wrote it. An answer whose fingerprint is not that revision's, or for a revision that does not exist, is passed over.
* *Open* comments are those nobody has resolved, the same for everybody ([review-tasks.md](review-tasks.md)).
* Days are the reader's own calendar days.

## The same round in Portal

A project's *Document reviews* in Portal (`apps/portal/src/docRound.ts`, `docRoundApi.ts`, `sections/DocumentRound.tsx`) reads and writes these
same entries through the Portal's room routes, with no switch, so nothing is said twice. `docRound.test.ts` holds both readings together.

* Each document says in a sentence who was asked, who has looked, who wants changes and how many of their notes are open, with one next step.
* `ask` may carry `ready: {rev, line}`: what was changed, written with *Tell Ben it is ready for another look*. Reader passes over it. A round
  counts as told when it was written after the newest revision was shared. Until then someone who looked before has no row in *Needs you*; Reader's
  list still says that it waits for them.
* A note is *dealt with* when a reply starts with "Dealt with.", and open again after one that starts with "Still open.": ordinary replies, so
  everybody counts the same. Reader's *Next open comment* keeps its own rule, whose word was last.
* *Needs you* on Home reads the rooms of the person's projects (at most 40) when it shows and when the person comes back to the window, and the
  rooms of the projects concerned when one of them changes.
* **Live** (`docRoundLive.ts`). The Portal tells of a change to the room, of a new revision and of tasks. It says nothing of a new note or
  reply, so an open review is also read again every 20 seconds while it is in view. News is put in without taking away a box somebody types
  in, and what they read stays at its place on the screen. An answer is always about the revision that was there when the person came.
* **A note becomes a task** (`docTasks.ts`). The task is on the project's board, and the last line of its notes links back to the note. That link is
  all that ties the two, so the note shows the task to whoever may read the board, and nothing is written to the review.
* **Finishing** writes the same `closed` as Reader. When something is not settled the box says what, and the person decides. Afterwards everyone sees
  the revision, who said what and when, the notes and the tasks. A newer revision opens the review again once its author tells people.
* **A reminder** is the ask written again, with `reminded` on that person and `since` for when each was asked. After three working days, once a day for each
  person. It moves the ask to the top of their *Needs you*; nothing else is sent. Reader passes over both, and drops them when it writes the round.

## The 256 KB limit

Set by the Portal: `MAX_PDF_BYTES` in `service/document_review.rs`, because a revision is stored in one snapshot (`MAX_CONTENT_BYTES`, 512 KB, for
the file in base64 and its text). Reader cannot raise it. Reader now says so first, with the size of this PDF, instead of after the text is
read and the form filled in. Raising it needs both limits, the request size and the storage quota in the Portal, and Reader's `MAX_SHARE_BYTES`.

## Verified

`apps/reader/test/looks.test.ts` covers the rules: counting, a new revision, a closed round, forged and misshapen entries, days, order, who can
be asked, open comments. `test/looks.ui.test.tsx` runs two people's Readers over a fake room: asking, answering, changing, taking back, closing,
a viewer, offline, full, hostile entries, another project, members that do not load, the start screen, the switch off.
`test/looks.two-people.integration.test.tsx` does it with real Minis and a Portal (`MINI_E2E_BINARY`). `test/review-panel.test.tsx` covers the size
message. Not looked at in a real window: the colours, the sticky line with the open comments and the layout at 360 px.

## Not done

* Old asks and answers are not tidied away. A project holds about 1800 of them; after that Reader says it is full.
* Nobody is notified. The list, the panel and Portal's *Needs you* are where it shows.
* The list knows a review's sharer but not who added its later revisions; a round begun by such a person shows there only if they
  still manage the project.
