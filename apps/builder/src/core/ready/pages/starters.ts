import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./starters.html?raw";

const plan = `APP: New starters - What somebody new needs before, on and after their first day, and who does it.
FOR: Teams somebody joins. The lead, the buddy and the new person each see what is theirs.
VIEWS:
- Arriving: everybody who is starting with how far their list is, and beside it the way through one person's first weeks.
- To do: the steps of everybody that are still open, late ones first.
- The usual list: the steps everybody gets, by the day they belong to.
STYLE: ${STYLES.starters}
FEATURES:
- Add somebody with their first day, buddy and lead, and the usual steps come with their dates
- Whoever is hired in an app that keeps candidates, such as Interviews, is offered at the top and starts with one press
- Steps stand under Before the first day, The first day, The first week, The first month and Later
- A step is done by the buddy, the lead, the new person or somebody else by name; Only mine shows one's own
- Tick a step off, with Undo; what is late says by how many days
- Change the usual list for everybody who starts from then on
- Copy one person's first weeks as text
RULES:
- A usual step has days after the first day; its date is the first day and those days. A first day that moves takes the steps that are not done along.
- Another buddy or lead takes over the steps of the one before by itself.
- Settled in is somebody past the first month with every step done.
STATES:
- Arriving: opens with two examples. Without any: Nobody is arriving yet.
- To do: Every step of everybody is done.
- The usual list: comes with twelve steps, which become the team's own when somebody is added.
MINI: tables starters, steps (each belongs to a starter) and usual, shared with the workspace from the line at the top. Comments and handing over come from Mini. Nothing about health, pay or papers belongs here: everyone who uses the app can read it. The widget (steps of this week) and the reminders (nine in the morning, for one's own steps) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add Sam Lee, starting in 7 days, with the buddy Tom Reed: the list has 12 steps, the first day has three, and Lunch with the team is for Tom Reed.
2. Move the first day by two days: every step that is not done moves by two days, and Undo puts them back.
3. Tick off Tell the team who is coming: it is gone from To do and counts under Before the first day. Close and open the app: all is still there.`;

export default {
  id: "starters", name: "New starters", icon: "hire", html: together(html), plan,
  description: "What somebody new needs before, on and after their first day, and who does it.",
} satisfies ReadyPage;
