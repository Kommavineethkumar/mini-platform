# From a review to work that gets done (Reader, Labs)

Part of *Review notes on the page* (`labsReviewMarks`); code in `apps/reader/src/tasks/`. It builds on
[reviewing a versioned PDF together](document-review.md) and stands beside [asking teammates to look](review-looks.md): a comment says
what is wrong, a task says who does something about it.

## What people see

**Before.** Under each comment of a review: *Make a task…*. A comment has no menu in Reader and this is the one thing in it, so it is a quiet
button, not a menu of one row.

**During.** A small form opens under the comment: its first line as the title, who does it ("No one yet", or somebody the board can give
work to), *Make task* and *Cancel*. Under them, before anything is sent, what the board will see: the title, the whole comment, the
passage it quotes, the page, the review's title, and a link back.

**After.** The comment says "Task made", with *Open*, for everyone who has the review open. While somebody else's is being made it says
"Ben is making a task", and there is no second button.

| Case | What is there |
|---|---|
| May only look (viewer, guest) | "Task made" and *Open*. No *Make a task…* |
| Offline | The form says so and keeps what was typed. "Task made" stays as last seen |
| Two people press at once | One task. The second person's form gives way to "Task made" |
| The answer is lost on the way back | Reader looks on the board for the task. Found: "Task made". Not found or not to be told: it says that it could not confirm it, and that trying again looks on the board first |
| The task was deleted on the board | *Open* says it is not there any more, and *Make a task…* is back |
| Another project in front, a personal copy, the switch off, presenting, refused by the Portal | Nothing, and nothing is opened or loaded |
| A teammate's Reader is older, or has the switch off | They see the comment as before |

**The way back.** The link in the task opens the review at the comment: its page, its passage where it can be placed, and its row in the panel
with the focus on it. With the review already open here, the PDF, and anything being written, stay as they are.

**What it does not say.** A task does not resolve its comment, not even once it is done: whether the comment is dealt with is a person's to say
("Finishing a comment", below). An answer to the comment does not close the task either.

**No title of a task beside the comment.** The room everyone shares names only which task it is, so what somebody typed as its title is read on the board.

## Finishing a comment

After two revisions nobody knew which of fifteen comments still mattered. *Resolve* says that one is dealt with. It is a note between
teammates like the rest: anyone who can comment may do it, and anyone may take it back.

**One meaning of open.** A comment is *open* until somebody resolves it, for everybody alike. Before, Reader called one open until the person had
had the last word on it, which was another list for each person; that is gone from the screen.

| Moment | What is there |
|---|---|
| An open comment | *Resolve*, on the line of its task: "Make a task…  Resolve" |
| Its task is done on the board | "Task done", *Open* and *Resolve* |
| Resolved | It folds into one line at the end of the list, "4 resolved". Opened, each says "Resolved by Ben, 10:42" (or the day) with *Reopen*. Its marker leaves the page while the line is folded, and is grey while it is shown; one shared with open comments counts those alone. The numbers of the others stay |
| Somebody answers a resolved comment | It is open again, for everyone, and says "Open again: Asha replied after it was resolved." The reply field of a resolved comment says so before: "Reply and open it again" |
| Above the comments | "3 open", *Previous* and *Next open comment* (`,` and `.` anywhere in Reader), and once anything is resolved or has a task a choice: *Open*, *All*, *Without a task*. The choice stays while the review is open |
| Nothing is open | "No open comments." |
| *Looks good* while comments are open | It goes through. The panel says "3 comments are still open." beside the answer, before and after |
| May only look | Who resolved what, the count, the choice, the keys. No *Resolve*, no *Reopen* |
| Offline | What was seen last. *Resolve* says "You are offline. You can resolve this comment when you are back online." |
| Two people press at once | One entry. The second person hears that Ben resolved it first |
| I am writing an answer in a comment that a teammate resolves | It stays where it is, and says so. Once I am done it folds with the next change |
| Not known yet, another project, a personal copy, the switch off | Every comment as before, no count and no buttons |
| A teammate's Reader is from yesterday | They see every comment as open, and an answer of theirs opens a resolved one here all the same |

**How.** `done:<review>:<comment>` in the room `review-tasks`, beside the tasks' entries: `{ v: 1, state: "resolved", name, replies }`, written with
`ifSeq`; *Reopen* takes the entry out, with `ifSeq` too. `replies` is how many answers whoever resolved it had seen. The comment is resolved
while it has no more than that, and none that the Portal dates after the entry. So nobody has to write anything when an answer comes, an answer that crossed with
the press is not lost, and an older Reader's answer counts. An older Reader looks up `task:` entries by name and never meets these. No word of the comment is in the entry.

**Task done** is read from the review's own project board, by the route that makes the task: one request that asks for tasks naming this review, when a
comment has a task, again when Reader is looked at again, and every minute while it is in view. Done means the board's own Done column (the one its review rule names, else the last). When it cannot be read,
"Task made" stays.

## How it works

* **The task** goes on the board of the review's own project, over `portal.api`, by the route Board and Mini's own discussions use (`POST
  /projects/{id}/tasks`), as the person who pressed. The people come from that board (`GET /projects/{id}/board`). Reader has that access
  for its reviews already and asks for no new one.
* **Kept for everyone** in one room for each project, `review-tasks`: `task:<review>:<comment>` is `{ v: 1, state: "making", name }`, then
  `{ v: 1, state: "made", task, name }`. No title, word or file name is in it. It opens with a review of the project in front, not before.
* **Never two.** The entry is taken first, with `ifSeq`, so one person wins. Then the board is asked for a task whose notes end with the
  link to this very comment. Only when there is none is one made. A "making" that never ended counts for two minutes. So a lost answer, a closed
  window or an entry somebody deleted leads to the task that is there, not to another one. When the board cannot be asked, none is made.
* **A teammate's word.** Anyone who may write can write an entry. It is looked up only for a comment the Portal gave; its shape and the task's id
  are checked; the name shown is the one the Portal has for whoever wrote it. *Open* asks the Portal for the task as this person, so a made-up
  id says that the task is not there. What a hostile client can do is hide *Make a task…* until *Open* is pressed.
* **The key.** A shared item's key for a review is its id. `<review>~<comment>` names a comment in it. `onOpen` takes both; Reader still names the
  item by the review alone, so there is one discussion for a review. A Reader from before this says that such a link leads to no review.

## Seen through (Labs, `labsReviewWork`, `apps/reader/src/reviewwork/`)

A switch of its own, off by default. It brings *Make a task…* along when *Review notes on the page* is off, and gives an agent nothing more.

* **The line under the comment** says "Task · In progress", who has it and the day it is due, in place of "Task made". Done has a tick.
* **The marker on the page** (with *Review notes on the page* on) gets a tick beside its number once every comment on that passage is settled.
* **Under the panel's title**, once a comment has a task: one small segment for each comment, by page, filled when it is settled, and "4 of 9
  settled". Where the gaps are is where work is left. *Settled* means that its task is done, and nothing else: resolving a comment is
  counted on its own ("3 open"), and having had the last word is not it. When all are, "Everything in this review is settled." shows in one visit, and is not said again
  for the same number of comments (`mini.reader.reviewwork.v1:<workspace>:<review>`, that number, on this device).
* **More › Go over it together…**, with two or more open comments (none that is settled or resolved) and Schedule here: Schedule's own new event form, filled in with "Go over “<review>”",
  the open comments as numbered lines (page, who, up to 160 characters each, 1,900 in all), its next open time, three minutes a comment
  (15 to 60), and the way back to the review. The person adds people and presses Create there. Reader makes nothing.
* **Where it looks.** `teamboard.tasks.list.v1` with `{ limit: 500 }`, only when a comment has a task: on opening, on coming back into sight and when a
  comment gets a task. Never on a timer. The account, organisation, workspace and project in front are compared with the review's before and after,
  and the answer has to be a project's board. With no answer, or a list so long that a task may be left out, the line is "Task made" again
  and nothing is counted.
* **Known limit.** Which task belongs to a comment is a teammate's word (above). One who writes another task's id there makes that task's
  state show. Board cuts the notes it lists, so the link in them is not always there to check it by.

## For agents

`reader.review.comments.v1` (`none`) lists the comments of the review that is open in Reader: page, passage, words, who, replies, whether it is
`open`, who `resolved` it and when, whether it waits for the person's answer (`waitsForYou`), and whether it has a task and that one is done. `{"open": true}`
leaves the resolved ones out. While Reader cannot tell, it lists all and says so in `note`. It reads what the panel shows and asks for nothing, so an agent never sees more
than the person. Not in a personal workspace, not with the switch off, not for a review of another project. Teammates' words carry
`untrusted`. Long reviews come in parts (`next`).

## What changed

`mini.shared.did`, after it is saved and only while that review is still the one on show: "commented on it", "replied to a comment", "asked
teammates to look", "changed who is asked to look", "said it looks good", "said it needs changes", "took back an answer", "shared it for
review", "shared a new revision" (once the review is the item on show), "made a task from a comment", "resolved a comment", "reopened a comment". No page, name or word of a comment.

## Not done

* Whether Board is turned on here is not known to Reader (it may not list other apps' actions). *Open* then gets Mini's own notice that Board
  is not here; the task is on the Portal's board all the same.
* Which column a task is in is shown only with *See a review through* on. Without it Reader says only that the task is done.
* The two switches count apart: "3 open" is what nobody resolved, "4 of 9 settled" is whose tasks are done.
* Old entries of resolved comments are not tidied away. The room holds 2000 of these and the tasks' together; then Reader says it is full.
* The form has no due date, and suggests nobody.
* A review that is not open is not read for an agent.

## Verified

`apps/reader/test/review-tasks.test.ts` (the rules), `review-tasks.ui.test.tsx` (two people's Readers over a fake room and board: both press at
once, a lost answer, offline, a viewer, forged entries, another project, the switch off, a link to a comment, the action) and
`review-tasks.two-people.integration.test.tsx` (the real SDK, Portal and board). Resolving: `review-resolve.test.ts` (the rules),
`review-resolve.ui.test.tsx` (two Readers: both press, an answer, a comment in use, the keys, the choice, a viewer, offline, a hostile entry) and
`review-resolve.two-people.integration.test.tsx`. *Seen through*: `review-work.test.ts` (the rules, and Schedule's own reader of what is sent) and
`review-work.ui.test.tsx` (two people's Readers over a fake room and Board). How any of it looks in the window, in both themes and at 360 px,
was not looked at with these changes.
