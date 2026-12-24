# Your events from other workspaces

Someone with a personal workspace and a team or two has a schedule in each, and one more in every team project. With this on, Schedule shows
the person's own events from the others beside the ones of the schedule that is open, and says when two of them clash.

Labs switch: **Your events from other workspaces** (core setting `labs.otherSchedules`, off by default). With it off nothing is asked, read
or drawn.

## What a person sees

- **In Week and Day** a solid block with a stripe and a dot in the place's colour, the title, the time and the place by name. In Month and in
  the Agenda a row with the same dot. They cannot be dragged or edited. They are not in the River or in Everyone's day.
- **A press** opens a small card: the title, when it is, "In Personal. Only you see this here.", and "Open in Personal", which opens Schedule
  there on that event: in a pane beside this one where two fit, else by going to that workspace.
- **One line under the header** with a chip for each place that has something in the days shown. A press hides or shows the place. The line is
  not there when no place has anything.
- **Clashes.** Two timed things that overlap by a minute or more and both take the person's time, one of them at least in another place. An
  event here counts when the person hosts it, was asked to it or alone sees it, and has not said they can't come. What lasts more than 12
  hours does not clash, nor what is over, nor the same thing kept in two places (same title, same times). Both blocks say it, a button in the
  line goes from one to the next, and the event dialog says "You have Dentist in Personal then, 3 – 4 PM." as a time is chosen.
- **Open times** in Find a time, Fit my tasks and Copy my free times leave those times out, and never say by what. A place that is hidden
  counts for nothing. At most 42 days are known at once, so a task put further ahead than that is not checked. Hold focus time, the Agenda's
  free time and How full each day is still go by this schedule alone.

## What crosses, and what does not

An app's view knows only its own workspace, so the shell gathers (`ui/shell/src/frame/otherScheduleFrames.ts`) and tells the one view that
asked. For each event of the person's: an id, the title, the start, the end and the day. For each place: a name, a colour, personal or team,
and a key made from its address that does not say the address.

- **Only what is theirs.** An event of a team's schedule they do not host and were not asked to is left out, and so are the busy times others
  share. Schedule answers which are theirs only to the person themselves, never to the Agent. Where it cannot tell, the event is left out and
  the line says to open Schedule there once.
- **Titles and times only.** Notes, people, links and answers are dropped in the shell (`ui/shell/src/state/otherSchedules.ts`), before
  Schedule hears anything.
- **Only while nobody else may be looking.** While the person presents, the window is locked or someone is beside them, the view is told `{}`
  and everything goes at once. It comes back when that is over.
- **Never further.** They are kept apart from this schedule's events (`stored`), so they are in no room, export, widget, action, reminder or
  answer to the Agent, and not in what "Share when I'm busy" tells the team.

## Where it is kept

Nowhere. The shell holds an answer in memory for a minute, and the view while it is open. What is saved on this device is the switch and the
keys of the places the person hid (`schedule.places.hidden.v1`).

## Good to know

- "Other" goes by the view's own workspace, not by the one in front, since a pane can show another.
- A workspace and its projects share one set of Only me events. They are read once, with the workspace, and not at all beside that workspace
  itself, where they are on screen already.
- What is read is what Schedule keeps on this device. A schedule that was never opened on this device, or not for a while, shows as it was
  then, and one never opened looks the same as an empty one.
- An event elsewhere that the person said no to is still shown, and still clashes: the answers do not cross.
- Two messages and two commands: `schedule.others {from, to}` and `schedule.others.open {place, id, day}` from Schedule,
  `labs.otherSchedules {on}` and `labs.otherSchedules.places {places}` (or `{}`) from the shell.
