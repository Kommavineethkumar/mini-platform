# Starting a workspace or project with a set

A new project is four empty apps, and nobody says where to begin. A **set** puts the first items in: tasks with days on Board, two
notes, the meetings on Schedule and a canvas, linked to each other. The person sees all of it before anything is made, and one press
takes it out again.

| Set | For | The day it asks for |
| --- | --- | --- |
| A launch | From agreeing what is in it to looking back | Launch day |
| A weekly team | How you work, a weekly meeting and a look back | First weekly meeting |
| Something to find out | A question, conversations and what you learned | Share it by |

## Where it is

* **Home**, as one card, in a workspace or project where nobody has made anything: no task, no note, an empty team shelf and no set
  used before. Only for someone who may add things. "Not now" is for good on this computer, and so is a place that turned out to be in
  use. It is a suggestion like the others there, so it waits when Home already shows one.
* **"Start with a set…" in the command bar**, at any time, also for a place in use. The canvas layout goes beside what is drawn.

## Rules

* **Everything is shown first.** The dialog lists every item under its app, with its day, and each can be left out. The button says how
  many it adds. Days follow the one the person picks: none is before today, meetings are on working days at ten, never two at once.
* **They are ordinary items.** Tasks go through the Portal like any other. Notes, events and shapes are entries of the rooms the apps
  already keep, so they show at once for everyone, and no app knows they came from a set.
* **They are linked.** Each task links to the first note (Board's own links), the notes link to each other, and the first note goes on
  the team shelf, which is where a teammate looks first. After it, that note opens.
* **All or nothing.** When a part does not go through, what was made before it is taken out and the dialog says why. If even that
  fails, the command bar keeps the way back.
* **Taking it out leaves what somebody has worked on.** An item goes only if it is still as it was made: a note, an event or a shape by
  its number in the room, a task by when it last changed and whether anybody commented. The canvas layout goes or stays as one. What
  stays is named. "Undo" is on the notice, and "Take out the first items" is in the command bar for a day, on the computer it was
  made from.
* **Two people cannot fill a place at the same moment.** The room `starters` (Mini's own, app id `core`) holds one entry, `place`:
  which set, who and when. It is written first, against what was read, so the second person is told who was first.
* **An app that is off is left out,** and the dialog says so.

## Where the code is

`ui/shell/src/state/starterSets.ts` holds the sets as data and makes the plan (pure). `starterValues.ts` writes a plan the way each
app keeps it; `starterValues.test.ts` runs the apps' own checks over every set, so a change to what an app takes shows there.
`starterMake.ts` makes and takes back, `starters.ts` is the offer, the dialog's state and what was made last. The screens are
`frame/StarterCard.tsx` and `frame/StarterDialog.tsx`.

A new set is one more entry in `STARTER_SETS`. Keep it small: at most eight tasks, two notes and three meetings, in words that
read well with any name in `{name}`.

`starters.e2e.test.ts` starts a project as one person and reads it as another, on a Portal of its own.

## A team's own sets

"Save this as a set…" in the command bar, or at the end of the list of sets in a place that is in use, keeps the shape of a workspace
or project for the next one (`frame/KeepShapeDialog.tsx`). Everyone in the workspace can start from it: it is in the same list, with
who saved it, and goes through the same preview.

* **What is kept.** A task's title and its day. A note's title, its headings and its checklist lines, unticked. An event's title, kind,
  length, time and how it repeats. The names of frames on the canvas, as empty columns. Everything else stays: descriptions, comments,
  who did what, the rest of what was written, who was invited, join links. A set goes to the whole workspace while a project may not be
  open to all of it, so the dialog lists every line it keeps and each item can be left out.
* **Days** are counted from the day the project led up to, which starts out as the last day anything was due. A weekly series keeps
  its weekday.
* **The name** gives way: wherever the project's name stands as a word of its own, the next one's will. The dialog marks each place.
* **How much.** Forty tasks, six notes, twelve events and six frames in a set, and twelve sets in a workspace. The dialog says what
  does not fit. Notes from the team shelf come first, since a set's tasks link to its first note.
* **Where.** One entry `set-…` for each in the workspace's core room `starters`, beside the entry that says who started the workspace.
  Whoever may add to the workspace may save one and take one out, with "Undo". It is read as someone else's word: what is not right
  is left out.

What is kept is decided in `state/shapeOf.ts` (pure), read and written in `state/savedSets.ts`.

## The welcome for someone new

A person who has just been added to a workspace or project gets one card on Home there (`frame/NewHereCard.tsx`). It is not the
product tour (`state/welcomeTour.ts`), which shows Mini itself.

* **What it says.** The place and what it is for, who started it and with which set. Up to six people: who leads it first, then who is
  here now, then who looks after it. Up to three things: a task that is already theirs, then what the team keeps on its shelf, then a
  task nobody has. The first of them is marked "Start here" and has the button. Opening it moves the mark to the next, and after the
  last the card goes. With nothing to open it offers to go to what a teammate has open.
* **Who gets it.** Mini keeps, on this computer and for each account, which places the person knows. The first time it looks, somebody
  who joined the organisation in the last two weeks is new in all of them, and everybody else in none. A place added later is new.
  Whoever made the place is not welcomed to it, nor is somebody alone in it.
* **How long.** Until "Got it", or three days from when it first showed. The page's other suggestions wait while it is up.
* **It only reads.** Nothing is written for the team, so nobody can see who has or has not looked. It is held back while Mini is
  locked or the person is presenting. A read that fails shows nothing, and it is tried again when Home next comes up.

The rules are in `state/newHere.ts` (pure), what is read and kept in `state/newHereStore.ts`.
