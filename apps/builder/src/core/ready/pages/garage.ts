import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./garage.html?raw";

const plan = `APP: Car workshop - Which cars are here, what each one waits for, and who has said yes to what.
FOR: A small workshop: whoever answers the phone and stands at the counter, the people who work on the cars, and whoever hands a car back.
VIEWS:
- In the workshop: the cars that are here or come today by what comes next, what needs somebody now on top, and beside it one job with its next step, more work, parts and all that happened.
- Bookings: the next seven days with the cars of each, and how many hours are still free.
- Cars: each car with its owner and everything that was done; the ones to call because something is due come first.
STYLE: ${STYLES.garage}
FEATURES:
- Book a car by its number plate: one that was here before comes with its owner, a new one is added on the way
- Take a car in with what is on the clock, where the key hangs, and photos of the damage it came with
- Write down more work with its price, copy the question for the customer, and keep who said yes or no and when
- Order a part and tick it when it is here, or take one from the shelf
- Tick what was looked at before a car is ready, tell the customer, and hand it back with what is due next and when
- Undo on every step
RULES:
- More work counts in the price only with a yes. A car is not ready while an answer is missing, work with a yes is not done, or a part is on its way. What is found once it was ready takes it back into the workshop.
- A yes is to a price: when more work costs more than that, the customer is asked again.
- What was not looked at before a car is ready stands on the job until it is handed back.
- A car is to call when something is due in the next thirty days, or was, and it is neither here nor booked.
- A plate is the same with or without spaces, and in small letters.
- Mini sends nothing by itself. The app counts prices without a currency.
STATES:
- In the workshop: opens with examples. Without a car: No car here.
- Bookings: an empty day says how many hours are free. Cars: No car yet.
MINI: tables cars, jobs (each belongs to a car), extras (called more work), orders, parts and story (each belongs to a job), and limits (the hours that fit in a day), shared with the workspace from the line at the top. Everybody who can open the app sees every owner, and the page says so. The owner, the part and the shelf are records of the person's other apps where they have them, else a name, so Branch stock can take off what was used. at and promised are text, so only the day of a booking stands on Schedule. Comments and handing over come from Mini. The widget (the cars that are here) and the reminders (an hour before a car is promised, and at eight on the day a part comes) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press Book a car, type the plate LK 42, add its owner Kim Vale, then The bell is broken for today: it stands under Comes today. Press The car is here: it reads Nobody has it yet.
2. Take it, press I found something and write New horn for 40: it reads Ask the customer. Press Yes and save: 40 counts under Agreed. Order one part: it reads Waits for a part, and It is ready is not offered.
3. Tick the part and the new horn, press It is ready, then Kim Vale knows, then Hand it back with Yearly service in a year: the car shows it under Cars. Undo takes it back.
4. Close and open the app: all is still there.`;

export default {
  id: "garage", name: "Car workshop", icon: "car", html: together(html), plan,
  description: "Which cars are here, what each one waits for, and who has said yes to what.",
} satisfies ReadyPage;
