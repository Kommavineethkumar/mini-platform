# Recipes and the apps you made

An app made in Builder keeps records in tables ([builder-app-records.md](builder-app-records.md)). Recipes can start when something
happens to one of them, and use the table's actions as steps. No AI is needed, and the made app gets no new permission. The code
is in `apps/recipes/src`: `made.ts`, `recordStart.ts`, `recordLook.ts`, `recordWork.ts`, `madeIdeas.ts`.

It is one more thing Recipes looks for by itself, beside a bill that is due or a trip that is over, and what
[recipes-app-events.md](recipes-app-events.md) says of those holds here: one after another, how often in a day, the yes a step may wait
for, "Pause all routines", and pausing when an app can't be asked three looks in a row.

## What a person gets

- **Starts.** "When something happens" lists each made app with, per table: "A customer is added", "A customer's stage changes to…",
  "A customer's next contact comes". The last asks which day (on it, 1 to 14 days before, a day after), a time, and what to leave
  out (a stage "Done"). The record's fields are answers in the same picker other starts use.
- **Steps.** "Add a customer", "Change a customer", "Find customers", under the app's name and icon. A choice is a list, a date is "the day it
  runs" or a day that is picked. What only Mini calls (the widget, reminders) is not offered.
- **Ideas.** "For the apps you made", above the recipes: at most four, found by the shape of a table (a stage, a date to come, something that
  can be over), never by its name. One opens the routine's sheet filled in, with what it does; nothing is kept until Save. Hide is for good, for those apps.

## How a change is noticed

A made app has no way to tell Recipes anything: that would need the right to call other apps' actions. So **Recipes looks**
(`lookHost.ts` `lookMade`). One host entry for the workspace, `when:made`, runs every 5 minutes while Mini is open, there only while a routine
that is on needs it. It is not the hourly `when:apps`, since somebody just did something here. It reads each table's list action,
which only reads, and compares `createdAt` and `updatedAt`, which the list now gives, with what it saw before (`record-look:<routine>`). A
change counts whichever door it came through: the page, the launcher, the Agent, an import. All routines look before any of them starts.

The words come from the declaration: the list action's output has `x-record` (`records.ts` `recordWords`). They are cut to one short line
and shown as text. An app added before this has neither, and is offered after it is changed and added again.

- Only what happens after the routine is switched on counts. A change to the routine that leaves what it waits for alone loses nothing.
- A look that finds nothing leaves no line in the history and no run. The host writes its usual row in Activity.
- Each record is a run of its own, one after the other. **More than 10 at one look run for none**, and one line in the history says so:
  that is most often an import. A recipe that takes nothing from the record runs once for all of them.
- A stage that changed and changed back between two looks is not seen. For a stage, the 5,000 latest records that have it are known;
  an older one could start it once when it is changed.
- A date that came while Mini was closed is made up for, if the date itself is not over.

## No circles

- What a recipe's own step changed starts nothing: not that recipe, not another. Recipes keeps which records its steps added, or which
  fields they changed, for two days (`record-own:<list>`). For an import step it is what changed while it ran.
- What an agent part changes can't be told apart. A recipe with one that may change the same table is refused, and so is the long way
  round, by way of other routines (`KnownEvent.byAgent`, `causedCircle` in `chain.ts`).
- At most 20 starts in 24 hours, or what the person says under More options. What comes after that is left out, and the history says so.
- Another app's own code can still set a stage back in answer to a change; the day's limit holds there too.

## What a record says is data

Values go in as one plain line each (several for an answer that takes several), without control characters. A `{{…}}` in a record is not
filled in. It may come from an imported file or a teammate, so it counts as written outside Mini (`KnownEvent.outside`): no value goes into a
command, and an agent's prompt says `[name: see event_context]`, with the value in the quoted block. Only Recipes itself sends
`recipes.record.changed`; `recipes.trigger.event.v1` ignores it, and the Agent cannot set such a routine up.

## Shared records

They are read from the copy on this device, brought up to date when the app is open. A routine runs only in the Mini of the person who
made it, also for a teammate's changes; two people with the same routine get two runs. The sheet says so.

A step that adds to shared records asks first, so a run waits there for the person's yes. The idea that adds to Board runs in Full, since
Board is shared; adding that one task is all its recipe may do.

## Not here yet

The start in `recipes.routine.create.v1` and in "Try it"; two conditions in one start; starts right away, without the wait of a look, and a way to have it look now.
