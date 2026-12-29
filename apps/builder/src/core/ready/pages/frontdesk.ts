import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./frontdesk.html?raw";

const plan = `APP: Front desk - What a desk does every day, the messages people leave there, and who has read them.
FOR: Whoever takes turns at a front desk: a clinic, an office, a school, a club house or a group of volunteers. One person opens, another closes, and nothing should be forgotten in between.
VIEWS:
- Today: who is at the desk, the messages one has not read yet, and the daily jobs for opening, during the day and closing, each ticked with who and when. Other days are one press away.
- Messages: what is open, who it is for and who has read it, and what was done in the last week.
- Last 7 days: jobs down, days across, with who did each one and what was left out.
STYLE: ${STYLES.frontdesk}
FEATURES:
- Add daily jobs with when they are done, by what time, on which days and how
- Start with a usual list, and change it
- Tick a job off for the day; the next day it is there again
- Leave a message for one person or for whoever comes next, also for a later day
- Say with one press that one has read what is there
- See who is at the desk now, from an app that plans shifts
RULES:
- A tick belongs to a day and to who made it. Each person has a record a month for each job, so two people never write over each other and somebody who may only add can tick too.
- A message is new for everybody it is for until they say that they have read it, except for who left it.
- A job counts from the day it was added. A day with nothing ticked was not a day at the desk, so nothing is missing on it.
- Shifts are only read (mini.records("shift")), after the person said yes once.
- Everybody who uses the app can read every message, and the page says so. Nothing about a visitor's health or papers belongs here.
STATES:
- Today: opens with examples. Without a daily job: What does the desk do every day?
- Messages: No messages. Last 7 days: Once there are daily jobs, you see here who did each one.
MINI: tables jobs, ticks (each belongs to a job), notes (called messages) and reads, shared with the workspace from the line at the top. day is a date, so a message for a later day stands on Schedule. The widget (how much of today is done) and the reminders (at nine on the day a message to oneself is for) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press Add a daily job and add Water the plants: it stands under Opening, and Today says 0 of 1 done.
2. Tick it: Today says All done. Press Day after: it is there again, not done.
3. Press Leave a message and write Ring the plumber for Kim: it stands under Messages, for Kim.
4. Close and open the app: all is still there.`;

export default {
  id: "frontdesk", name: "Front desk", icon: "bell", html: together(html), plan,
  description: "What a desk does every day, the messages people leave there, and who has read them.",
} satisfies ReadyPage;
