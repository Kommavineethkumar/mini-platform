import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./kitchen.html?raw";

const plan = `APP: Kitchen timers - Several timers at once, and when to start each dish so all is ready together.
FOR: Anyone who cooks more than one thing at a time.
VIEWS:
- Timers: a ring for each timer that runs, a new one by name and length, quick lengths and favourites
- Ready together: the dishes with how long each takes, when to eat, and a countdown to the next start
STYLE: ${STYLES.kitchen}
FEATURES:
- Start a timer from a quick length, a favourite, or a name and minutes such as 10 or 1:30
- Pause a timer, add or take off a minute, change its name, or remove it and undo it
- A calm bell when one is ready, which comes again until it is stopped
- Keep a timer as a favourite, and edit the favourites
- Type the dishes and when to eat: each gets its start time and a bar, and starting one gives it a timer
RULES:
- A timer that runs keeps the moment it ends, so it is right after the device slept or the app was closed
- The bell comes every 4 seconds until the person presses Stop or Space; with the sound off, the ring and the words show it
- A dish starts at the time to eat less the time it takes; a time that has passed today means tomorrow
- When it is too late for the time to eat, it offers the first time at which all can be ready
- A length is 1 second to 24 hours
STATES:
- Timers: with none, two cold rings and a line on how to start
- Ready together: with no dishes, a line on what to add
MINI: timers, favourites, meal, sound and view are kept with save(). The widget (what is ready next, and when) is saved with save("widget") from timers the person started only, in keep(). What is ready, and which dish to start, is told by Mini when the app is closed: save("reminders") in remind().
DONE WHEN:
1. Press "5 min" and then "Tea": two rings run at the same time, each with its own time
2. Press Pause on one, then "Go on": it goes on with the time that was left
3. Close the app for a minute and open it again: the timers show a minute less
4. In Ready together, set the time to eat to an hour from now: each dish shows its start time, and the next one counts down`;

export default {
  id: "kitchen",
  name: "Kitchen timers",
  description: "Several timers at once, and when to start each dish so all is ready together",
  icon: "food",
  html,
  plan,
} satisfies ReadyPage;
