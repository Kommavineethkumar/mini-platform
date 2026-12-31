import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./habits.html?raw";

const plan = `APP: Habits - Small things done often: one press a day for each, and the whole year in small squares.
FOR: Anyone who wants to keep up a few small habits, every day or some days of the week.
VIEWS:
- Today: a ring that fills as habits are done, the last seven days to go back to and the weeks before them, and one wide button for each habit.
- Year: every habit as a year of small squares, with how long it has gone on and the longest time.
- My habits: add, name, colour, order, and how often in a week.
STYLE: ${STYLES.habits}
FEATURES:
- One press marks a habit as done, and one more takes it back
- Any of the last seven days can be filled in later
- A habit is for every day or for 1 to 6 times a week
- Days or weeks in a row, the longest time, and how many of the last 30 days
- A break for an illness or a holiday, for one day, some days or until further notice: it does not end the days in a row
- Stop a habit and keep its year, and start it again
- Ideas for a first habit
RULES:
- An every-day habit counts days in a row. The others count weeks that reached their number. A week begins on Monday.
- Today and this week only count once they are done, so nothing is lost while the day is still going.
- A day of a break that was missed is passed over, and so is a week with such a day in it. What is done in a break counts.
- A stopped habit is not under Today from that day on, and is under Year still.
- Removing a habit removes its days, and Undo brings both back.
STATES:
- Today: opens with four example habits, marked as examples. Without habits it asks what you would like to do more often.
- Year: No habits yet, and where to add one.
MINI: habits are in localStorage "app:habits", each with the days it was done on and, once stopped, the first day without it. Breaks are in "app:breaks". The widget (how many are done today) is saved in keep(), never from the examples. run() and longest() give the numbers.
DONE WHEN:
1. Start your own and add Walk outside: the examples are gone, and Today says 0/1. Press it: the ring is full and it says all done.
2. Go to yesterday in the week and press it too: it says 2 days in a row.
3. Close and open the app: both days are still there, and Year shows two filled squares.`;

export default {
  id: "habits", name: "Habits", icon: "check", html, plan,
  description: "Small things done often: one press a day for each, and the whole year in small squares.",
} satisfies ReadyPage;
