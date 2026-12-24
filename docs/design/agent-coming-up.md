# What is coming up, answered once

"What's coming up?" used to take a model one call for each app, a search for each app's tool before it, and its own joining of
the answers. `agent.coming.list.v1` does it in one read-only call: `apps/agent/src/core/coming-up.ts`, answered by the Agent's
worker, drawn by `apps/agent/src/ui/ComingUpCard.tsx`.

## Which apps, and by whose leave

| App | Action asked | What is taken |
|---|---|---|
| Schedule | `schedule.events.list.v1` | events that are not over; one that is somebody else's is only counted |
| Trips | `trips.list.v1`, `trips.get.v1` for the next four | the trip over its days, bookings and timed plans, what to do before it by a day |
| Reminders | `platform.reminder.list.v1` | when each next shows |
| Board | `teamboard.tasks.list.v1` | open tasks with a day: yours, and those nobody has |
| Notes | `notes.todos.dated.v1` | open to-dos whose line names a day, back to 30 days ago |
| Bills | `bills.upcoming.v1`, `bills.team.v1` | payments, and the last day to cancel; of the team's, those the person looks after |
| Shared costs | `sharedcosts.coming.v1` | costs that come every month, and the day a group settles up by |
| Keep in touch | `keepintouch.coming.v1` | birthdays and other dates; not "say hello", which has no day of its own |
| Belongings | `belongings.coming.v1` | the last day to return, a warranty's end, a loan due back |
| Chores | `chores.list.v1`, `chores.team.v1` | the next time each is due; of the shared ones, the person's turn and those nobody has |
| Cookbook | `cookbook.week.get.v1` | planned dinners |
| Habits | `habits.list.v1` | the first day each is due, and how often |

* **Each app is asked as the caller.** A worker's call on behalf of an agent stays an agent's, so an app's own limits (a private
  event is only "A private event", a booking's code is left out), the person's rules and Ask or Read mode hold as if the model
  had made the call. Another app that asks is refused: it would read every app through this one.
* **`<ns>.dates.list.v1` is not used.** Those are for the person and their Schedule and refuse an assistant on purpose
  ([dates-items](../../developer/dates-items.md)). Apps that offer only that (Portal, Canvas, Reader) come back in
  `onlyInSchedule`, to be mentioned when the person asks whether that is everything.
* **What a team shares is asked of the app, never of the team's room.** The app gives an agent the list of the workspace or project
  in front, from the copy of a list this person opened, so nobody hears of anything they cannot see there. What is somebody else's
  to do is counted (`forOthers`), not named. A copy from an earlier day says which day. A list not opened here for a month is in
  `teamListNotOpened`, to be mentioned only when it is asked about: most teams share neither.
* **Not in a Room (Customs).** There, results are walled app by app, which one joined answer would get around. The run asks the apps.
* **A bot with an allowlist** has it only when the list names it: it reads reminders, a platform read that has to be named too.

## Days and times

* The apps answer in the time of the computer Mini runs on. When the person's clock is another, events and reminders are moved to it,
  `timeZone` says so and the card has a line. The loop fills in the zone by name (`timeZone`, from the person's device), so a day after
  a clock change there is right too. A run that knows only the distance from UTC (`tzOffsetMinutes`) uses that.
* **What is only a day stays that day.** An event from midnight to a later midnight is a whole day and is never moved.
* **A time in a trip is the time at that place.** It is marked (`placeTime`, "Time at that place") and never moved, as Trips does
  not know the zone. Among timed things of the same day it stands by its own clock.
* What began before the first day and is still on stands first on that day, with `since`.
* **Repeats.** An event and a payment stand on every day they fall on. A habit is one line, on its first day, with how often. A chore
  has only its next day, because the one after it counts from the day it is done.
* Late things are apart, and only when today is one of the days asked for. At most 28 days in one look.

## What could not be read

Every app has six seconds, and they are asked side by side. One that fails, is slow, is not allowed or waits for an OK is in
`couldNotRead` with a plain reason, never its error text; so is one read in part ("Only events up to …"). An app that is not
installed is not mentioned. The answer is kept under 7,400 characters, because a chat keeps 8,000 of a step and the card is drawn
from it: more is cut from the far end and counted in `more`.

## What it costs

It is not among the tools a run starts with: that cost 2.5% on every task in `pnpm eval:agent`. One line in the system prompt says
that it exists (0.8%), and `find_tools` loads it. The task "what is coming up" there holds it to one look.

## Tested by

`apps/agent/test/coming-up.test.ts` (rules), `coming-up-apps.test.ts` (eight apps' own workers and storage, two of them with a team's list), `coming-up-card.test.tsx`.
