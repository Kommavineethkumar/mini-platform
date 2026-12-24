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

**What it does not say.** The Portal keeps no "resolved" for a comment; Reader calls one *open* until the person has had the last word on it
([review-looks.md](review-looks.md)). A task does not change that, and an answer to the comment does not close the task: the board says
where the task stands, and "Task made" claims no more than that it was made.

**No title of a task beside the comment.** The room everyone shares names only which task it is, so what somebody typed as its title is read on the board.

**No filter for "without a task".** The panel has no row of filters, only *Next open comment*. One more control there for this would crowd it.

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
  settled". Where the gaps are is where work is left. *Settled* means that its task is done, and nothing else: the Portal has no "resolved",
  and having had the last word is not it. When all are, "Everything in this review is settled." shows in one visit, and is not said again
  for the same number of comments (`mini.reader.reviewwork.v1:<workspace>:<review>`, that number, on this device).
* **More › Go over it together…**, with two or more open comments and Schedule here: Schedule's own new event form, filled in with "Go over “<review>”",
  the open comments as numbered lines (page, who, up to 160 characters each, 1,900 in all), its next open time, three minutes a comment
  (15 to 60), and the way back to the review. The person adds people and presses Create there. Reader makes nothing.
* **Where it looks.** `teamboard.tasks.list.v1` with `{ limit: 500 }`, only when a comment has a task: on opening, on coming back into sight and when a
  comment gets a task. Never on a timer. The account, organisation, workspace and project in front are compared with the review's before and after,
  and the answer has to be a project's board. With no answer, or a list so long that a task may be left out, the line is "Task made" again
  and nothing is counted.
* **Known limit.** Which task belongs to a comment is a teammate's word (above). One who writes another task's id there makes that task's
  state show. Board cuts the notes it lists, so the link in them is not always there to check it by.

## For agents

`reader.review.comments.v1` (`none`) lists the comments of the review that is open in Reader: page, passage, words, who, replies, whether the
person has the last word (`open`), and whether it has a task. It reads what the panel shows and asks for nothing, so an agent never sees more
than the person. Not in a personal workspace, not with the switch off, not for a review of another project. Teammates' words carry
`untrusted`. Long reviews come in parts (`next`).

## What changed

`mini.shared.did`, after it is saved and only while that review is still the one on show: "commented on it", "replied to a comment", "asked
teammates to look", "changed who is asked to look", "said it looks good", "said it needs changes", "took back an answer", "shared it for
review", "shared a new revision" (once the review is the item on show), "made a task from a comment". No page, name or word of a comment.

## Not done

* Whether Board is turned on here is not known to Reader (it may not list other apps' actions). *Open* then gets Mini's own notice that Board
  is not here; the task is on the Portal's board all the same.
* Where the task stands (its column, done) is shown only with the switch above.
* The form has no due date, and suggests nobody.
* A review that is not open is not read for an agent.

## Verified

`apps/reader/test/review-tasks.test.ts` (the rules), `review-tasks.ui.test.tsx` (two people's Readers over a fake room and board: both press at
once, a lost answer, offline, a viewer, forged entries, another project, the switch off, a link to a comment, the action) and
`review-tasks.two-people.integration.test.tsx` (the real SDK, Portal and board). How it looks in the window, in both themes and at 360 px, was
not looked at with these changes. *Seen through*: `review-work.test.ts` (the rules, and Schedule's own reader of what is sent) and
`review-work.ui.test.tsx` (two people's Readers over a fake room and Board; not seen in a window either).
