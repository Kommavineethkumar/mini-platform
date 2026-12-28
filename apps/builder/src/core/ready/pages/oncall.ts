import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./oncall.html?raw";

const plan = `APP: On call - Who to tell now, and what the next one should know.
FOR: A team that takes turns to be reachable, also from different countries: whoever is on call, whoever is next, and everybody who has to reach them.
VIEWS:
- Now: who is on call, until when and who is next, what the last one handed over, and what is still open.
- Shifts: every shift to come by day, and each time that nobody has.
- Handed over: the shifts that are over, with what was written for the next one.
STYLE: ${STYLES.oncall}
FEATURES:
- Add the same hours for one person on several days at once, and the last week of the plan again for the next one
- Write what the next one should know during the shift, or after it
- Take over with one press, with Undo: the shift begins now, and what is still open and was with the last one is one's own
- Keep what is open with who has it, what to know and the incident it is about; tick it off when it is done
RULES:
- On call is everybody whose shift has begun and not ended. Two people can be on call at once.
- Taking over is offered from an hour before a shift that follows another one. Until somebody does, it says that they have not taken over yet.
- A shift that is taken over early begins then, and the one before ends then.
- Times are on the clock of whoever reads them. A shift added for several days has the same hours on each day where it was added.
STATES:
- Now: opens with examples. With no shift: Nobody is on call now, Who can be told?
- Shifts: Say who is on call and until when. A time nobody has is shown here too.
- Handed over: Each shift that is over stands here with what was handed over.
MINI: tables shifts and points (what is open), shared with the workspace from the line at the top. Comments and handing over come from Mini. What a point is about is an incident of the team's Incidents app, picked in the form. The widget (who is on call) and the reminders (when one's own shift begins, and 15 minutes before it ends) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press Add shifts, write one's own name, from now, for 3 days: Now shows it with until when, and Shifts lists three.
2. Press Write what you hand over, write The copy is slow and save. Add what is open: it stands under Still open.
3. Add a shift for Sam Lee that begins when this one ends: Sam is next. Close and open the app: all is still there.`;

export default {
  id: "oncall", name: "On call", icon: "phone", html: together(html), plan,
  description: "Who to tell now, and what the next one should know.",
} satisfies ReadyPage;
