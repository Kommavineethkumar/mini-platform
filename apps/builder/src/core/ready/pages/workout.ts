import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./workout.html?raw";

const plan = `APP: Workout timer - Times work, rest and rounds with a big clock, and keeps your finished sessions.
FOR: Anyone who exercises at home or in a gym and wants to look up once and know what to do now and for how long.
VIEWS:
- Timer: the routine that is chosen, a large countdown in a ring, what is next, and the whole plan beside it
- Routines: every routine with its length and its exercises, to use, change, copy or remove
- History: minutes on each of the last seven days, and every finished session by day
STYLE: ${STYLES.workout}
FEATURES:
- Press Start -> five seconds to get ready, then each part counts down by itself until the end
- Pause and carry on, skip a part, go back to its start, or end early
- A sound at each change and in the last three seconds, with a button to turn it off
- Make a routine with a warm-up, exercises with their own work and rest seconds, rounds, a rest between rounds and a cool-down
- Remove a routine or a session, and undo it
RULES:
- The time comes from the clock of the device, so it is right after the page has slept
- After the last exercise there is no rest; between two rounds there is one rest, the one between rounds when it is set
- A session ended before half a minute is not kept; the length kept is the time that ran, without pauses
- The total of the last seven days is the sum of the minutes shown for each day
STATES:
- Timer: with no routine, a button for a new one and one that brings back the three from the start
- History: a line that says when a session is kept, and a button to the timer
- Reopened in the middle of a session: it is there, paused, where it was
MINI: routines, sessions, chosen, sound, view and run are kept with save(). The widget (minutes on each of seven days, with the last of them named) is saved with save("widget") from finished sessions only, in tellWidget().
DONE WHEN:
1. Choose "Short and fast" and press Start: the ring counts down from 5, then the warm-up starts by itself
2. Press Pause, wait, and press Carry on: the countdown goes on from the same second
3. Remove a routine and press Undo: it is back in the same place
4. Finish a session, close the app and open it again: the session is still in the history`;

export default {
  id: "workout",
  name: "Workout timer",
  description: "Times work, rest and rounds with a big clock, and keeps your finished sessions",
  icon: "timer",
  html,
  plan,
} satisfies ReadyPage;
