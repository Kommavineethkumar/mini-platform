# Request forms

A team that gets asked for things ("can you make a banner?", "the printer is broken") wants the same few answers each time, in one place, and
the person who asked wants to know how it is going. A request form is a short list of questions on a team board. Whoever answers them makes a
task on that board and follows it until it is done.

## What a person does

1. **Board's More menu, "Request forms"** lists the board's forms and has "New form". Once a board has a form, **"Make a request"** stands beside
   "New task", so nobody has to know the menu.
2. **Making a form** takes a name and at least one question. The first is always a short answer that everyone gives: it becomes the task's title.
   The others are a short or a long answer, one of a few choices, a date, yes or no, or the day it is needed by, which becomes the task's due date.
   "Where requests go" picks the column, the person and a label; left alone, requests go to the first column and to nobody.
   A question with choices can also **show its answer on the card, as a label**, so the board shows how urgent a request is without opening it. A label
   has up to 24 characters, so a longer choice has to be made shorter first.
3. **Filling one in** first says where the request goes, who gets it, and **who will see the answers**, with a way to see the list of people.
   Then it asks the form's questions, and the fields that the board needs on every task.
4. **After sending** the task is on the board. Whoever asked follows it, so they hear when it moves, changes hands, gets a comment or is finished.
   "Your requests", under the forms, shows the column each of theirs is in.
5. **Turning one down.** On a task that somebody asked for with a form, the button that deletes it reads "Turn down" and asks why. The task goes off the
   board without counting as done, whoever asked gets a message with the reason, and "Your requests" shows it as "Not taken on" with the reason for 30 days.
   Undo, or "Recently deleted…", brings the task back, and whoever asked hears that too. Who may turn one down is who may delete it: the Portal decides.
6. **"What came in"** stands beside "Make a request" with a number while a request waits for somebody, for people who can change the board. It lists the
   requests nobody has picked up, the longest wait first, with "Take it" and "Give to…" on each, and under them the ones that somebody has. Taking one
   offers Undo, which leaves it alone once it has changed hands again. A request counts as picked up when the task names somebody or is out of the columns
   where work waits to begin. On the board, a card that has waited a day or more says for how long. Guests and view-only people read the same list from
   "Request forms".
7. **"Ask another team"**, at the end of the list, shows the forms of the other boards this person may add tasks to, this workspace's first, and what
   they asked those teams for. The form opens there and then: nobody has to find the other board first.
8. **From elsewhere.** "Copy link" in a form's menu gives a link that opens the form for a teammate who can open this board. "Make a request" in Mini's
   launcher lists the open board's forms. Mini's Agent can read the forms and send one (`teamboard.forms.list.v1`, `teamboard.request.send.v1`), in the
   person's name and with their permissions. Sending shows to other people, so it counts as `external`.
9. A form's menu also changes it, stops it from taking requests for a while, or removes it for everyone, with Undo. The tasks stay either way.

## Who can do what

A form belongs to one board, so it is seen by exactly the people who can open that board. There is no page or link for anybody else.

- People who can add tasks to the board can make a form, change it and send a request.
- Guests and view-only people can read the forms and every answer on the board. They can't add tasks, so they can't send a request; the form says so and
  offers "Ask for access…". The Portal decides this, not the form.
- A personal board has no forms.
- "Ask another team" lists the boards that the Portal says the person may add tasks to, and reads and writes each with that person's own permissions. A
  board they can't add to is not named. Who sees the answers is the other board's team, and the form says so before the first question.

## What is kept, and where

Two shared lists of the board's own place, next to its saved views and follows:

- `board.forms`: one entry for each form (`src/forms.ts`), at most 30.
- `board.requests`: for each task made with a form, which form and who asked, under the task's id. An entry counts only when the person it names wrote it.
  It holds no answers. For a request that was turned down it also keeps the title, the reason, who said so and when: that is all that is left once the task
  is gone, and it counts only when that person wrote it. It is not shown after 30 days, nor once the task is deleted for good. Entries of tasks that are gone are tidied up by whoever has the board open.

"What came in" keeps nothing: it is read from the tasks and from when each was asked for.

The answers are the task: the title, the notes with each answer under its question, the due date and the fields. They change, move and go away with it, and a
form that is changed or removed changes no task that was made with it.

## When something goes wrong

- A form names people and columns by id and name. One that is gone is passed over: the request goes to the first column, or to nobody.
- If a teammate changes, stops or removes a form while somebody is filling it in, what was typed stays on screen and the dialog says what happened.
- If the answer to "make this task" is lost, the board looks for the task before it says that sending failed, so a second press makes no second task.
- A board that doesn't answer is left out of "Ask another team", which says that some did not answer and offers to try again. Up to 40 boards are read.
- If a request reaches another board but following it fails, the last screen says so and where to follow it by hand.
- A link to a form that is gone says so. A link pressed while a form is being filled in leaves that one open, with what was typed.
- Two people who change one form at once: the second is told, and nothing is written over.

## Forms of an app made in Builder

An app made in Builder that shares its records with a workspace can have request forms too. Each answer becomes a record in the app. The person who fills
one in does not need the app, and follows what they asked for from Mini itself. It is one kind of form with the Board's: what every form is (a name, the
questions, how it is checked, its links) stands in `sdk/types/requestForm.ts`, and the dialog lists the open board's forms under the apps'.

It stands in the shell, so every made app has it at once, also one that was made before.

### What a person does

1. **"Request forms…"** is in Mini's search and in the app's View options. It lists the forms of every made app of the workspace, by app, and "Your requests"
   on top.
2. **Making a form** takes the app on this computer. A question is a field of the table the form fills. The first is the field that names a record. What the
   team fills in itself (how far it is, who has it, who asked) is not asked; files, sums and links to another app's records can't be. A field that every record
   needs always needs an answer.
3. **Filling one in** says first which app it goes to and that everyone who can see its records sees the answers and the name.
   It goes by the app's own checks, in the app's words, and a field nobody was asked about gets the start the app gives it (`x-record.says`).
4. **After sending** the record is in the app, as if it was made there: the first status, the person's name where the app keeps who asked, and `addedBy`.
5. **Following.** "Your requests" says how each one stands, who has it, and what an answer to "please approve" was. Opening one shows its fields and its
   comments, and the asker can write one. While Mini is open they are told when it moves, changes hands, is written on or is removed, not of what they did
   themselves. The newest 30 are followed on each computer they were sent from.
6. **"Copy link"** gives a link that opens the form for anyone in the workspace, with or without the app: pressed in Mini, or put into Mini's search.
7. A form's menu changes it, stops it for a while or removes it for everyone, with Undo. The records stay.

### Who can do what

The Portal decides, by the app's own rooms and by what the team chose in "Who can do what". Mini reads and writes as the person.

- Whoever can add to the workspace and to that table can send a request. Somebody the app lets only look reads that before they
  write anything. Whoever can add makes forms too and changes the ones they made; the others are for who can change everything.
- Guests and view-only people can read a form where they can read the app's records, and can't send one.
- An app whose records a person may not see is not named to them, and neither are its forms.
- When the app stops sharing its records, its forms are not shown any more.

### What is kept, and where

In the app's own shared place in the workspace, beside its records (`ui/shell/src/state/madeFormsModel.ts`):

- `<key>.forms`: one entry for each form, at most 30, with what its table keeps, so that it can be drawn without the app. `table.<table>` stays when a form is
  removed: whoever asked for something with it still sees how it goes.
- `<key>.requests`: for each record made with a form, who asked and with which form. An entry counts only when the person it names wrote it.
- The record itself in `<key>.t-<table>`. Its id is made before it is sent, so sending again after an answer that was lost adds no second one.

`core/forms` is Mini's own list for the workspace: the ids of the apps that have forms and no names, so that a form is found without the app.

### Limits

- The app's own page is not running when a form is sent, so a check that only its page makes is not made. What the table says every record needs is asked for.
- A team rule that starts with a new record runs in the Mini of the person who added it, when that one has the app.
- A link pressed outside Mini doesn't open the form. Put into Mini's search, it does.
- A form from before the app was changed is brought up to date by "Change this form". Until then it asks what it was saved with.
