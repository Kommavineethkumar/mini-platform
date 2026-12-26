# A job starts when something happens in an app (Recipes)

What the page [cross-app-flow.md](cross-app-flow.md) ("Apps to Recipes") says of every app event holds here. This page adds the
events of the everyday apps, how Recipes learns of them, how often a routine may start, and where a run stops for the person.

## The events

| Event | When | Told by | An answer can be |
| --- | --- | --- | --- |
| `bills.bill.added` | you add a bill | Bills, at once | its name, the day it is due next |
| `bills.bill.due` | a bill is due tomorrow | Recipes looks (`bills.upcoming.v1`) | its name, the day |
| `keepintouch.birthday.soon` | a birthday is a week away | Recipes looks (`keepintouch.coming.v1`) | the name, the day |
| `spending.limit.passed` | you pass your budget for the month, once a month | Recipes looks (`spending.month.v1`) | the month |
| `trips.trip.soon` | a trip is a week away | Recipes looks (`trips.list.v1`) | its name, first and last day |
| `trips.trip.ended` | the day after a trip | Recipes looks (`trips.list.v1`) | its name, first and last day |
| `recipes.record.changed` | something changes in an app the person made | Recipes looks, every 5 minutes ([recipes-made-apps.md](recipes-made-apps.md)) | any field of the record |

Never an amount, a note or an address from the first six. A bill that a recipe, an agent or a task added is not told: only what the person did counts.

**The look** (`src/appLooks.ts`, `src/lookHost.ts`). A day comes by itself, so there is no moment at which an app could tell. One
host entry for the workspace, `when:apps`, asks those apps once an hour, there only while a routine that is on needs it. The ones
about a day start from 8:00. Each bill, trip or person starts a routine once for each date, also when Mini was closed for a day.
What was over already when the routine was made starts nothing. An app that can't be asked three looks in a row pauses the
routine, which says why. No app had to change for this but Bills.

**One after another** (`turns` in `src/events.ts`, `src/eventRest.ts`). Two bills added in a row are two things to do. The second
waits until the run for the first is over, or was answered, up to 20 of them. The other events keep what they had: one that comes
while a run is going is left out.

## It can't start itself

* What a recipe's step, an agent or a task did sends nothing (`startsRoutines`).
* An event Recipes looks for can't say who made it so. Each lists the actions that could (`causes`): a recipe that may use one is
  refused for it, in the sheet, for an agent that makes the routine, and again when it is about to start.
* The same goes for the long way round: a routine that starts another, which adds the bill the first one waits for
  (`causedCircle` in `src/chain.ts`). It counts what each may do, not what it did.

## How often, and how much

* **Most times in a day** (`Routine.perDay`): 20 in 24 hours unless the person says otherwise, 500 at most, in a routine's More
  options. What comes after that is left out, and the history says so.
* The pause between two runs (`cooldownSec`), five failures in a row and "Pause all routines" hold as for any routine. What comes
  during that pause is not made up for.
* How much one run may do is the Agent's own: its most steps and its spending limit.
* After another recipe there is no limit of its own: the first one has it. A page the person watches has one for each page
  ([recipes-page-change.md](recipes-page-change.md)).

## Nobody is there

A run that something started does what the recipe's mode and the routine's allowed actions let it do. At a step that asks first,
or in Ask mode at one that reaches outside Mini or deletes, it **waits**, up to a day, and asks: what the step is and exactly what it
would be given, with secrets hidden (`src/asking.ts` `askYes`). Yes runs that one step and goes on. No leaves only that step out. Only
the person can answer (`src/waitingRuns.ts`), and the yes counts for that run alone.

A step that the routine's own list does not allow, or any changing step in Read only mode, is still left out. A run on a schedule
still leaves out the steps that ask, as it always did: it has another time.

## Ready-made ones

`src/ready/happened.ts` has five to begin from, with the others in the list the Routines tab has, each shown only where its app is
installed: a note after a trip, what to pack before one, a birthday a week away, the limit for the month, and a new bill.
