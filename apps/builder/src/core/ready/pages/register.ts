import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./register.html?raw";

const plan = `APP: Class register - Who is here today, with one press for each person, and how often each was here in the past weeks.
FOR: Teachers, trainers and choir leaders who note who came, day by day, alone or several of them together.
VIEWS:
- Register: one day as a ruled page, with here, late, away or excused for each person and the count beside it.
- Past weeks: a grid with a line for each person and a column for each day, and who has been away several times in a row.
- People: the names in the group, and the groups.
STYLE: ${STYLES.register}
FEATURES:
- One press for each person, and each mark has a word and a shape of its own
- Everyone is here, or the others are, with one press
- A note for a person or for the whole day
- Any day can be opened, corrected or cleared
- Several groups, with names pasted as a list
- Leaders of one workspace can keep one register together, also at the same moment, each on their own device
- The day's register copied as text
- One month, some weeks or all days on paper or as a PDF, with how often each was here, or copied for a spreadsheet
- On the keyboard, H, L, A and E mark a person and go to the next, and the arrows move around
RULES:
- Here = here or late. How often someone was here is out of the days marked here, late or away; excused days are left out.
- Away in a row counts back from the latest marked day. An excused day neither counts nor ends it. From 3 times it is mentioned.
- Pressing the chosen mark again takes it away. A day with nothing in it is not kept.
- What two leaders mark at the same time stays, unless it is the same person.
- Removing a person takes them out of all counts. Undo brings them back with their marks.
STATES:
- Register: opens with an example group, marked as one. With no names it says Nobody in this group yet, with a button to add people.
- Past weeks: No days in this time. Each day you mark becomes a column here.
MINI: tables groups, people (each in a group, with a place in the list), months (one for each person and month, a line for each day: "8 Away: Left at four") and days (a note for a whole day), shared with the workspace from the line at the top. The open group is in localStorage "app:group". The widget (here on the latest day, by mark) is saved in tellMini(), never from the example. All counts come from now(), tallyOf(), figuresOf() and awayInRow().
DONE WHEN:
1. Start your own group and paste Ana, Bo and Cem on three lines. The register shows three names and 0 of 3 here.
2. Mark Bo away and press the button for the others: it says 2 of 3 here. Copy as text lists Bo under away.
3. Mark Bo away on the two days before as well. Past weeks says Bo has been away the last 3 times.`;

export default {
  id: "register", name: "Class register", icon: "clipboard", html, plan,
  description: "Who is here today, with one press for each person, and how often each was here in the past weeks.",
} satisfies ReadyPage;
