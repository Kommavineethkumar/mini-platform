import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./mood.html?raw";

const plan = `APP: Mood calendar - Choose a face for each day and see your month and your year at a glance.
FOR: Anyone who wants to remember how their days were, with one press and nothing they have to keep up.
VIEWS:
- Month: the day that is open with its five faces, a few words and tags, and the month beside it
- Year: a small square for every day of a year; a press opens that day
- Counts: days by mood, days with each tag, and what was written, for this month, this year or all days
STYLE: ${STYLES.mood}
FEATURES:
- Press a face -> the day is saved and shows in the month and the year; another press changes it
- Add a few words and tags to a day; make a tag by typing it, rename or remove tags in one place
- Leave a day blank again, or remove a tag, and undo it
- Open any earlier day from the month, the year or what was written
RULES:
- One mood for each day: Great, Good, Okay, Low or Hard. Each has its own outline, face, word and colour
- Days that are still to come cannot be opened; a day without a mood is blank and nothing is said about it
- Counts are numbers of days. For a tag the words say which mood came most often, or a mix when two are level
- The week starts on the day that is usual where the person lives
- No streaks, no scores and no advice
STATES:
- Month: every day blank, with the question for today and the five faces
- Counts: a line that says where the counts come from, and a button to today
MINI: days (by date), tags, range and view are kept with save(). The widget (the last five days with their mood, never the words written) is saved with save("widget") in keep(), from the person's own days only.
DONE WHEN:
1. Press Good for today: the face shows on today in the month and in the year, and Counts shows 1 day for Good
2. Press "Leave this day blank", then Undo: the face, the words and the tags are back
3. Rename a tag: every day that had it shows the new name
4. Close the app and open it again: the days are unchanged`;

export default {
  id: "mood",
  name: "Mood calendar",
  description: "Choose a face for each day and see your month and your year at a glance",
  icon: "heart",
  html,
  plan,
} satisfies ReadyPage;
