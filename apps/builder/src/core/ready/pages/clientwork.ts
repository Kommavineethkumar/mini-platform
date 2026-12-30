import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./clientwork.html?raw";

const plan = `APP: Client work - Work for clients that comes back with a last day: the papers they still owe, a second look, and the day it is sent in.
FOR: An accountant's or bookkeeper's office, a tax adviser, or anybody who does the same work for many clients again and again.
VIEWS:
- To do: every job by what has to happen next, with one open: its next step, the papers from the client, and what happened so far.
- Deadlines: every last day, late ones first, then week by week and month by month.
- Clients: who looks after each one and who to talk to, with all their jobs, also those that are sent in.
STYLE: ${STYLES.clientwork}
FEATURES:
- A job for a client with its last day, the papers to ask for, who does it and who checks it
- Tick a paper off when it is here, and keep the file with it
- Copy a mail that lists what is still missing, and say that they were asked
- Ready to check, then somebody else says it is right or what has to change
- The client agrees or wants changes, where the job needs that
- It is sent in, with the number of the receipt and what was sent
- A job that comes back every month, 3 months or year starts again with the same people and papers
- A new job can take the list of papers from another client's job with the same name
RULES:
- Whoever did a job does not check it. A job can be set to need no second look.
- The next job starts once, also when two people send one in at the same time, and not for somebody who is no longer a client.
- The last day of a month stays the last day of a month. One due on the 30th is due on the last day of February, and on the 30th again after it.
- The app sends nothing to a client or an office: a person does, and says so.
- Everybody who can open the app can read everything in it, and the page says so.
STATES:
- To do: opens with examples. When there is nothing: No job is under way.
- Deadlines: the same.
- Clients: No clients yet.
MINI: tables clients, jobs (each for a client), papers and steps (each of a job), shared with the workspace from the line at the top. Comments and handing over come from Mini. The widget (what is the person's turn) and the reminders are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press New job, write a client, then what it is with its last day, and save: it is under To do.
2. Press Add papers and write two with a comma: it waits for papers. Tick both: every paper is here.
3. Press Ready to check. Somebody else presses It is right, then It is sent in: the next one is there with the same papers. Close and open the app: all is still there.`;

export default {
  id: "clientwork", name: "Client work", icon: "bank", html: together(html), plan,
  description: "The papers clients still owe, a second look, and every last day.",
} satisfies ReadyPage;
