import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./incident.html?raw";

const plan = `APP: Incidents - When something stops working: who is on it, what is known, and what to do after.
FOR: Teams whose work others count on. The one who leads writes, and everybody else reads instead of asking.
VIEWS:
- Now: the incident that is going on with how long it takes already, its stage, who leads and who helps, an update to write and what happened so far. When nothing is going on it says so.
- Past: the ones that are over with how long each took, and three numbers over the last 90 days.
- To do after: what was decided so that it does not happen again, late ones first.
STYLE: ${STYLES.incident}
FEATURES:
- Say that something is wrong in one form, with how bad it is, who notices it and who leads
- Move through Looking into it, Found the cause, Fix is in place and Over with one press, with Undo
- Write updates; each has its time and who said so, and the promised minutes to the next one count down
- Copy a short text for customers, without names or causes, or everything that happened
- Say what one looks at oneself with I can help, or lead it from here when somebody else led before
- A look back once it is over: plan a time, then write why it happened, what went well and what to do better
- Things to do after an incident, with who and by when, and Only mine for one's own
RULES:
- How long it took is from when it began until it was over. Over sets that time to now, and it can be changed.
- The next word is due the promised minutes after the last update. A reminder comes to the one who leads.
- Pressing a stage writes an update; words typed already in the box go with it.
STATES:
- Now: opens with an example. When nothing is going on: Everything is working.
- Past: Nothing is over yet. One that nobody looked back at says so.
- To do after: What you decide to do after an incident is listed here until it is done.
MINI: tables incidents, updates, helps and todos (each belongs to an incident), shared with the workspace from the line at the top. Comments and handing over come from Mini. The widget (what is going on) and the reminders are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press Something is wrong, write The phones are silent and save: Now shows it with 0 min and Looking into it.
2. Write an update and press Tell everybody: it is on top under What happened with its time. Press Fix is in place, then Over: it says how long it took, and Past lists it.
3. Add something to do after it for Tom Reed: it is in To do after. Close and open the app: all is still there.`;

export default {
  id: "incident", name: "Incidents", icon: "alarm", html: together(html), plan,
  description: "When something stops working: who is on it, what is known, and what to do after.",
} satisfies ReadyPage;
