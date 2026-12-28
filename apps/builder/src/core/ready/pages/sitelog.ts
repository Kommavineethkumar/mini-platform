import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./sitelog.html?raw";

const plan = `APP: Site diary - Who was on each building site each day, what was done, and what is still needed there.
FOR: A small construction firm with a few sites. Every crew writes its own part of the day; whoever runs a site sees all of it, and whoever orders sees what is needed by when.
VIEWS:
- Sites: each site with who runs it, how many people were there today, what held them up, and what is late or needed next.
- Diary: one site, newest day first: each crew with people, hours, what was done and photos, the materials that came, and working days with nothing written.
- Materials: what is late, needed in the next 7 days, or later, for all sites; one press says it is ordered, one that it is here.
- Hours: crews down, days across, for one site or all of them, week by week.
STYLE: ${STYLES.sitelog}
FEATURES:
- Add sites with who runs them and the day to be finished by
- Write a day for a crew: people, hours, what was done, photos, weather, and what held it up for how long
- The next entry starts with the crew, people and hours of the last one
- Ask for materials with how much and by when; take one on; say it is ordered, then here
- Copy the last 7 days of a site, or the hours of a week, as text
- See who is planned on a site today, from an app that plans shifts
RULES:
- Each crew has one entry a day on a site. When two people write the same crew's day at once, both stay to read, the hours of the first count, and it says so.
- Hours are people times hours for each. A crew is known by its name, whatever the capitals.
- A working day is missing when it is Monday to Friday, the site has an earlier entry, and nobody wrote. The weekend is not missing.
- Materials that came stand in the diary on the day they came.
- Shifts are only read (mini.records("shift")), after the person said yes once, and match a site by its name.
- Everybody who uses the app can read it, and the page says so. Nothing about somebody's health belongs here.
STATES:
- Sites: opens with two example sites. Without a site: Which sites do you have?
- Diary: Nothing is written yet. Hours: Nobody wrote hours in this week.
MINI: tables sites, entries (called diary entries) and needs (called materials), each of the last two belongs to a site, shared with the workspace from the line at the top. by and ends are dates, so they stand on Schedule; day is text, so written days do not. Somebody who may only add can write days and ask for materials. The widget (people on site today) and the reminders (half past four for whoever runs a site with nothing written, and the morning before materials are needed) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press Add a site and add Mill Lane. Press Write today, crew Bricklayers, 4 people, 8 hours: the site says 4 people, 32 h.
2. Write Bricklayers again for today: it says that they already have today here.
3. Press Materials, then Ask for materials: Bricks, needed by yesterday. It stands under Late. Press It is ordered, then It is here: it stands in the diary of today.
4. Close and open the app: all is still there.`;

export default {
  id: "sitelog", name: "Site diary", icon: "warehouse", html: together(html), plan,
  description: "Who was on each building site each day, what was done with photos, and what is still needed there.",
} satisfies ReadyPage;
