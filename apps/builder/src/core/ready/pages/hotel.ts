import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./hotel.html?raw";

const plan = `APP: Guest rooms - Which rooms are ready, what guests asked for, and what was found.
FOR: The team of a small hotel, a guest house or a hostel: the front desk, the people who clean the rooms and whoever repairs things. The desk says who leaves and who arrives, the others say when a room is ready.
VIEWS:
- Rooms: every room as a tile under what it needs next, the ones a new guest waits for first, and beside it one room with its next step.
- Requests: what guests asked for and what is broken, by when, and who sees to it.
- Lost and found: what was found and where it is kept, what guests look for, and who got what.
STYLE: ${STYLES.hotel}
FEATURES:
- Add many rooms at once ("101-112")
- Say once a day which rooms leave, stay and get a new guest
- Share the rooms out among the people who clean today, also from an app that plans shifts
- Say with one press that a guest has left, that one starts, that a room is done, or that it is not a good time
- A second look at a room before a new guest comes, or sent back with what is missing
- Write down what a guest wants or what is broken, with a time and a photo; a room that can't be used says so
- Keep what was found with its photo, its place and the day until it is kept; see what may be the thing a guest looks for
- Copy where everything stands for the next shift
- Undo on every step
RULES:
- The plan is for one day. On the next day a room with a guest stays and is to clean, any other is empty, until the desk says more.
- A room somebody left is looked at by a second person once the app is shared. That is a courtesy, no lock.
- A room can't be used while something open says so.
- What is late stands first. What was found is kept 90 days, or as long as the last one.
- Rooms have numbers and no guests' names: everybody who can open the app reads all of it, and the page says so.
STATES:
- Rooms: opens with examples. Without a room: Which rooms do you have?
- Requests: Nothing is open. Lost and found: Nothing was found.
MINI: tables rooms, asks (called requests, each may belong to a room) and things, shared with the workspace from the line at the top. Shifts are only read (mini.records("shift")). by is a date with a time, so what has a time stands on Schedule. The widget (what is left) and the reminders (a quarter of an hour before something is due) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press Add rooms and write 101-104: four rooms stand under Ready.
2. Press Plan today, write 101 under Leaves and 101, 102 under New guest: 101 reads Guest still in. They have left, I start, It is done: it is Ready.
3. Press New request, write The shower drips for 102 and tick that the room can't be used: 102 stands under Can't be used until it is done.
4. In Lost and found write down a grey scarf from room 101, then a scarf that a guest looks for: it says what it may be.
5. Close and open the app: all is still there.`;

export default {
  id: "hotel", name: "Guest rooms", icon: "bed", html: together(html), plan,
  description: "Which rooms are ready, what guests asked for, and what was found.",
} satisfies ReadyPage;
