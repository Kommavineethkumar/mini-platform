import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./runsheet.html?raw";

const plan = `APP: Event day - An event from the first plan to the look back, with the day itself minute by minute.
FOR: Teams who run a fair, a workshop, a wedding or an open day: weeks of getting ready, one day all over the place, and a next time.
VIEWS:
- Before: what is to do with who and by when, and who is asked for what, with the offers and what is booked against what the event may cost.
- The day: what is on now and what is next with the time that is left, and below it the whole plan with a line where the day is.
- After: how it went in one line, what went wrong, what went well and what to do next time, and what is left to do.
- All events: every event by its day, with what is still to do. An event opens where it stands: before, on its day, or after.
STYLE: ${STYLES.runsheet}
FEATURES:
- Things to do with who and by when; what is late stands out
- Offers for the same thing stand together; Book it counts the cost, and an offer says what it would leave
- Parts of the plan with their time, how long they take, who does them and where; who brings something stands in it when they arrive
- Now and Next change by themselves as the day goes on
- When it runs late, move everything that is still to come by 5, 10 or 15 minutes with one press; the time as it was planned stays beside it
- Something went wrong: one press on the day writes it down with the time, for the look back
- The next event starts with the plan, the list and the suppliers of the last, and shows what should go better this time
- Only mine shows one's own parts, and Mini reminds ten minutes before each of them and on the day something is due
- Copy the list, the plan, the look back or a thank you as text, or print the plan
RULES:
- A part ends after its minutes, or when the next one starts if it has none. A part that is ticked off is over.
- Moving takes only what has not started. Another day for the event takes the plan, the dates and the arrivals along.
- What is due after the day stands under After. Only what is booked counts as cost, and it needs a price.
- There is one currency for all events. Nothing is sent or paid from here.
STATES:
- The day: opens with an example in full swing. Without an event: No event yet. Without parts: Nothing is planned yet.
- Before and After say what to begin with while they are empty. All events: No events yet.
MINI: tables events, lines, todos, bookings and points (each belongs to an event), shared with the workspace from the line at the top. Comments, the Board and handing over come from Mini. The widget (what is to do, and on the day what is still to come) and the reminders are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add an event called Spring fair for tomorrow and two parts at 9:00 and 9:30: both stand in the plan, and the first is under First.
2. Press +10: they start at 9:10 and 9:40 and say when they were planned. Undo puts them back.
3. Under Before, add two offers for Food and book one: the cost counts only that one, and says what is left.
4. Add a next event: it has the plan, the list and the supplier, and shows what went wrong. Close and open the app: all is still there.`;

export default {
  id: "runsheet", name: "Event day", icon: "flag", html: together(html), plan,
  description: "An event from the first plan to the look back: what to do, who is booked, and the day minute by minute.",
} satisfies ReadyPage;
