import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./clienttrips.html?raw";

const plan = `APP: Client trips - Trips you plan for other people, from the first idea until they are home.
FOR: A travel agency or anybody who plans trips for clients: whoever looks after a trip, whoever books, and whoever answers when something changes on the way.
VIEWS:
- To do: what is still to do in all trips, the most pressing first: on hold until a day, still to book, papers to come, changes the client does not know of. Only mine shows one's own.
- Next 7 days: who is on the way now, and every flight, stay, transfer and tour of the week, of all trips together.
- Trips: on the way, to come, without dates, and home or cancelled, to search by trip, client, traveller or booking code.
- A trip, pressed in any list: what is still to do, the plan by day, the travellers with their papers, and the changes.
STYLE: ${STYLES.clienttrips}
FEATURES:
- Put a booking on hold until a day, then Booked with its code, or Let it go
- Change what was booked: the old and the new time go under Changes until somebody says They know
- Add a traveller with a passport to come, and a paper for everybody at once
- Copy the plan for the client, a change as a message, or what we still need, as text
- Cancel a trip and see which bookings still have to be cancelled
RULES:
- What is still to do is worked out and never typed. It also names nights without a place to stay, a booking that starts before the one before it ends, one that is not within the days of the trip, and a paper that runs out before the trip is over.
- A passport that runs out within 6 months after the trip is asked about once: the app does not know what a country wants. The answer counts for the trip's last day, so other dates ask again.
- Times are those of the place, as on a ticket, so everybody reads the same ones.
- The plan for the client has no prices, no notes, and says what is not booked yet.
- Passport numbers and copies of papers do not belong here, since everybody who opens the app sees every trip.
- The app books, pays and sends nothing.
STATES:
- To do: opens with examples. Without a trip: Add the first trip.
- When nothing is left, a trip says All set.
MINI: tables trips, bookings, travellers and changes (each belongs to a trip) and papers (each belongs to a traveller), shared with the workspace from the line at the top. The client and the supplier are records of the person's other apps where they have them, else a name. The widget (what is to do) and the reminder (the day before one's own trip starts) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press New trip, write Week in Rome with a first and a last day: its page opens.
2. Add a booking on hold until tomorrow: it stands under Still to do. Press Booked and write a code: it is gone from there.
3. Press It changed, give another time: Changes says the old and the new one, and To do says to tell the client. Press They know: it is gone.
4. Add a traveller: the passport is still to come. Press We have it and give a day before the trip ends: it says so.
5. Close and open the app: all is still there.`;

export default {
  id: "clienttrips", name: "Client trips", icon: "plane", html: together(html), plan,
  description: "Trips you plan for other people, from the first idea until they are home.",
} satisfies ReadyPage;
