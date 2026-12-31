import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./rooms.html?raw";

const plan = `APP: Rooms - Who uses which room and when, a free room when one is needed, and the rooms to get ready again.
FOR: A practice, an office, a school or a club with a few rooms that many people share. Somebody plans the week, everybody looks for a free room now and then, and somebody gets rooms ready between two uses.
VIEWS:
- Day: a free room for the time one asks for, then every room with its bookings along the hours, and how it is now: in use, ready, to get ready or out of use.
- Week: rooms down, days across, with who has each one.
- To get ready: rooms somebody has to see to, the next one that is needed first, and bookings that cannot take place as they stand.
STYLE: ${STYLES.rooms}
FEATURES:
- Add rooms with what is in them, how many people fit, and whether each has to be got ready after it was used
- Find a room that is free from a time on and for how long, and book it with one press
- Book by pressing a free time in a room's line, and repeat a booking for the next weeks
- Change a booking and the same one on all later weeks at once, or remove the later ones when it ends
- Say with one press that a room is ready, is free early, has something missing or is out of use
- Copy a week to the week after, and copy a week as text
RULES:
- A room has one booking at a time: a second one is refused, and says which rooms are free then. When two people booked at once, the first stays and the other shows under To get ready.
- What somebody says about a room is a record of its own, so people who may only add can say it. The last word counts.
- A room that has to be got ready needs it once a booking in it is over, until somebody says that it is ready.
- A room out of use takes no booking before the day it is expected back. Bookings it had show under To get ready.
- Everybody who uses the app can read every booking, and the page says so. The name of a patient or a visitor never belongs here.
STATES:
- Day: opens with four example rooms. Without a room: Start with your rooms.
- To get ready: Every room is ready. Week: a dash where a room is free.
MINI: tables rooms, uses (called bookings) and marks (what somebody said about a room), both belong to a room, shared with the workspace from the line at the top. starts is a date with a time, so bookings stand on Schedule. The widget (one's own next room, or the rooms to get ready) and the reminders (ten minutes before one's own booking) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the room Room 1, made ready after each use. Book it tomorrow from 9 to 10 for Advice hour: it stands in the line of Room 1.
2. Book Room 1 tomorrow from 9:30 to 10:30: it is refused, and says that Advice hour has it.
3. Press Out of use in Room 1: Advice hour shows under To get ready. Press It is ready: it is gone from there.
4. Repeat Advice hour for 4 weeks: it is there in each of them. Close and open the app: all is still there.`;

export default {
  id: "rooms", name: "Rooms", icon: "home", html: together(html), plan,
  description: "Who uses which room and when, a free room when one is needed, and the rooms to get ready again.",
} satisfies ReadyPage;
