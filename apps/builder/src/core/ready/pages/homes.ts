import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./homes.html?raw";

const plan = `APP: Homes - What tenants asked for, who comes when, and how each home was found.
FOR: A few people who look after rented homes for their owners: an agency, a housing group, a family with some flats. One answers the phone, others see to it, and the tenant hears about it.
VIEWS:
- Requests: everything by what comes next, what needs somebody now on top, and beside it one request with its next step, its pictures and all that happened.
- Homes: each home with its tenant, when the rental ends and the next inspection; the ones to think of first.
- Inspections: what is planned and done, and beside it one inspection, room by room, next to how it was before.
STYLE: ${STYLES.homes}
FEATURES:
- Add a home with who lives there, how to reach them, how to get in, who looks after it and who owns it
- Write down what a tenant asks for, with pictures and how soon
- Agree a visit with the day, the time and who comes, let it wait for a part or a yes, and write down what was done and what it cost
- Copy a message for the tenant: when somebody comes, and that it is fixed
- Inspect a home before somebody moves in, when they move out, or now and then: each room Good, Worn or Damaged, with a note and pictures
- Make a request of a room that is worn or damaged
- Copy an inspection, or the last twelve months of a home for its owner
- Undo on every step
RULES:
- A request is done when the tenant knows that it is fixed. In a home where nobody lives it is done at once.
- Every step is written down with its day and who did it.
- A visit whose day is over asks how it went. What waits comes back on its day.
- A move-out stands beside the last move-in, any other inspection beside the one before.
- The next inspection: the one that is planned, else the last one plus the months of the home. A home never inspected counts from the day it was added.
- The copy for the owner says nothing about the tenant. Mini sends nothing by itself.
STATES:
- Requests: opens with examples. Without a request: Nothing was asked for yet.
- Homes: No home yet. Inspections: No inspection yet.
MINI: tables homes, requests (each belongs to a home, visit and again are dates), story (each belongs to a request), checks (called inspections, each belongs to a home) and rooms (each belongs to an inspection), shared with the workspace from the line at the top. Everybody who can open the app sees every tenant, and the page says so. Comments and handing over come from Mini. The widget (what needs the person) and the reminders (half past eight on the day of a visit or an inspection, and two months before a rental ends) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press New request and add the home Lake Road 3 with the tenant Kim Vale, then The bell is broken: it stands under Requests.
2. Say who sees to it, then The visit is agreed for tomorrow: it reads comes tomorrow. It is fixed with a few words: it reads Tell the tenant. Kim Vale knows: it is Done. Undo takes it back.
3. Plan a Move-in inspection, press Good for every room and Finish it. Plan a Move-out and press Damaged for the Kitchen: it reads Worse than the move-in. Make it a request: it stands under Requests.
4. Close and open the app: all is still there.`;

export default {
  id: "homes", name: "Homes", icon: "home", html: together(html), plan,
  description: "What tenants asked for, who comes when, and how each home was found.",
} satisfies ReadyPage;
