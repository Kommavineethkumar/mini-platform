import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./runsheet.html?raw";

const plan = `APP: Event day - The plan of an event, minute by minute, that everybody who helps can follow.
FOR: Teams who run a fair, a workshop, a wedding or an open day and are spread over the place while it goes on.
VIEWS:
- The day: what is on now and what is next with the time that is left, and below it the whole plan with a line where the day is.
- All events: every event by its day, to open again.
STYLE: ${STYLES.runsheet}
FEATURES:
- Parts of the plan with their time, how long they take, who does them and where
- Now and Next change by themselves as the day goes on
- When it runs late, move everything that is still to come by 5, 10 or 15 minutes with one press; the time as it was planned stays beside it
- Tick off what is done, and see what was not
- Only mine shows one's own parts, and Mini reminds ten minutes before each of them
- Copy the plan as text or print it
RULES:
- A part ends after its minutes, or when the next one starts if it has none. A part that is ticked off is over.
- Moving takes only what has not started. Another day for the event takes the whole plan along.
- A new event starts with the plan of the one before, with the times as they were planned.
STATES:
- The day: opens with an example in full swing. Without an event: No event yet. Without parts: Nothing is planned yet.
- All events: No events yet.
MINI: tables events and lines (each belongs to an event), shared with the workspace from the line at the top. Comments and handing over come from Mini. The widget (what is still to come) and the reminders are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add an event called Spring fair for tomorrow and two parts at 9:00 and 9:30: both stand in the plan, and the first is under First.
2. Press +10: they start at 9:10 and 9:40 and say when they were planned. Undo puts them back.
3. Change the event to another day: the plan goes along. Close and open the app: all is still there.`;

export default {
  id: "runsheet", name: "Event day", icon: "flag", html: together(html), plan,
  description: "The plan of an event, minute by minute, that everybody who helps can follow.",
} satisfies ReadyPage;
