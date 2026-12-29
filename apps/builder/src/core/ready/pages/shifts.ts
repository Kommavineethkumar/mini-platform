import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./shifts.html?raw";

const plan = `APP: Branch shifts - Who works in which branch and when, which shifts need somebody, and who can step in.
FOR: A shop with several branches, or one place where people take turns, such as a front desk. Whoever runs a branch plans its week; everybody sees their own shifts, says when they cannot come and which ones they can take.
VIEWS:
- Week: people down, days across, for one branch or all of them, with each person's hours, how many are at work each day, and the hours nobody is planned for.
- Needs somebody: coming shifts that nobody has, whose person cannot come, or whose person is somewhere else at the same time, with who can take them, and the hours nobody is planned for.
- My shifts: one's own shifts to come.
STYLE: ${STYLES.shifts}
FEATURES:
- Add branches with who runs them, how many people they need each day, and from when until when somebody has to be there
- Plan a shift from its place in the week, and copy a week to the week after
- Say I cannot come, or I can take it, also in return for a shift of one's own
- Give a shift to whoever can take it, or swap two, with one press and Undo
- Copy the week as text
RULES:
- A shift stays with its person until somebody else has it, also when that person said they cannot come.
- Nobody has two shifts at the same time, in any branch. When two people plan the same person at once, both shifts stand under Needs somebody.
- What somebody says about a shift is an answer of its own, so whoever may only add can say it. The last thing a person said counts.
- A swap changes both shifts or none: when somebody else gave one away in the same moment, the other goes back. It is offered only while the shift in return is still with who offered it.
- With those times, a day that has shifts says which hours nobody is planned for. A day with none is a day it is closed.
- With only one branch there is nothing to choose: it is the one on the screen.
- A shift that ends before it starts goes on into the next day.
STATES:
- Week: opens with three example branches. Without a branch: Start with your branches.
- Needs somebody: Every coming shift has somebody. My shifts: You have no shifts to come.
MINI: tables branches, shifts (each belongs to a branch) and answers (each belongs to a shift), shared with the workspace from the line at the top. starts is a date and time, so shifts stand on Schedule. The widget (one's next shift, or how many need somebody) and the reminders (the evening before one's own shift; the morning of the day before for one that needs somebody, for who runs the branch) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the branch North. Add the shift Open for Kim tomorrow from 9:00 until 17:00: Kim has 8 h in that week.
2. Add another shift for Kim at the same time: it says that Kim is at North then.
3. Type Kim under My shifts and press I cannot come: the shift stands under Needs somebody. Type Lee as the name, say I can take it, and press Give it to Lee: Needs somebody is empty and Lee has 8 h.
4. Press Copy to the week after: the week after has the shift too. Close and open the app: all is still there.`;

export default {
  id: "shifts", name: "Branch shifts", icon: "clock", html: together(html), plan,
  description: "Who works in which branch and when, which shifts need somebody, and who can step in.",
} satisfies ReadyPage;
