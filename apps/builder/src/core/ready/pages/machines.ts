import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import rooms from "./rooms.html?raw";

/** A machine is booked the way a room is, so this app is the page of Rooms with other words and examples. Each pair has to be there: a test says when one is not. */
export const WORDS: ReadonlyArray<readonly [string, string]> = [
  // The names of what is kept and of the code go along with the words.
  ["Rooms", "Machines"], ["Room", "Machine"], ["rooms", "machines"], ["room", "machine"],
  ["<title>Machines</title>", "<title>Shared machines</title>"], ["<h1>Machines</h1>", "<h1>Shared machines</h1>"],
  ["Start with your machines", "Start with the machines you share"],
  ["Give how many people fit", "Give how many fit in"], ["how many people fit", "how many samples or parts fit in"], ["Fits ${r.seats}", "${r.seats} fit in"], ["fits ${r.seats}", "${r.seats} fit in"],
  ["what is in it", "where it is, and what to know"], ["what has to be there", "settings, and what has to be there"],
  ["get it ready after each use", "clean it after each use"], ["Got ready after each use", "Cleaned after each use"],
  // One state is to clean; the list of all there is to do has a wider name.
  ['["Ready", "To get ready"', '["Ready", "To clean"'], ["Ready | To get ready", "Ready | To clean"], ["To get ready", "To see to"],
  // A long run goes on through the night, from three in the afternoon to eight in the morning.
  ["to(v) - from(v) > 16 * 3600000", "to(v) - from(v) > 20 * 3600000"],
  // Another room does as well, another machine only when it is of the same kind: Microscope 1 and Microscope 2.
  ["const machineName =", 'const alike = (a, b) => same(a?.name.replace(/\\d+/, ""), b?.name.replace(/\\d+/, ""));\nconst machineName ='],
  ["(x) => x.id !== r.id && isFree", "(x) => x.id !== r.id && alike(x, r) && isFree"], ["(x) => x.id !== u.machine && isFree", '(x) => x.id !== u.machine && alike(x, get("machines", u.machine)) && isFree'],
  ["machineName", "nameOn"], ["then`}. ${free.length ? `Free then: ${free.join(\", \")}.` : \"No machine is free then.\"}`", "then`}.${free.length ? ` Free then: ${free.join(\", \")}.` : \"\"}`"],
  ["Next in this machine", "Next on this machine"], ["Nothing is booked in this machine", "Nothing is booked on this machine"], ["} is in ${", "} is on ${"],
  ["Write who uses the machine and for what, never the name of a patient or a visitor.", "Write who uses the machine and for what, never the name of a patient."], ["Write what it is for, not a visitor's name.", "Write what it is for. A person gets a number, never a name."],
  ['name: "Machine 1", seats: 4, has: "Desk, couch, sink", turn: true', 'name: "Centrifuge", seats: 24, has: "Left bench. Balance the tubes", turn: true'],
  ['name: "Machine 2", seats: 4, has: "Desk, couch, sink", turn: true', 'name: "Microscope", has: "Dark corner, with the camera", turn: true'],
  ['name: "Quiet machine", seats: 3, has: "Two armchairs"', 'name: "Drying oven", seats: 12, has: "By the window, up to 250 \\u00b0C"'],
  ['name: "Meeting machine", seats: 10, has: "Screen, whiteboard"', 'name: "3D printer", has: "Back shelf, 20 cm wide"'],
  ["Morning hours", "Water samples"], ["Advice", "Counting cells"], ["Afternoon hours", "Soil samples"], ["Team meeting", "Holder for the balance"], ["Chairs for eight", "The black material"], ["First aid course", "Ten lids"], ["The screen, and the practice doll from the cupboard", "Take the plate out when it is cold"],
  ["Machine 2: Something is missing", "Microscope: Something is missing"], ["Gloves, size M", "Immersion oil"], ["Quiet machine: Out of use", "Drying oven: Out of use"], ["The lamp is being repaired", "The door does not close"],
];

/** The longer words bring the page over its size, so the lines of Rooms that hold only a comment stay out. */
const html = together(WORDS.reduce((page, [from, to]) => page.replaceAll(from, to), rooms).replace(/^\s*(?:\/\/ .*|\/\*\*.*\*\/)\n/gm, ""));

const plan = `APP: Shared machines - Who has which machine and when, a free one when it is needed, and the machines somebody has to see to.
FOR: A lab, a workshop, a makerspace or a school with a few machines that many people share. Everybody books time on one, and somebody cleans and repairs them.
VIEWS:
- Day: a free machine for the time one asks for, then every machine with its bookings along the hours, and how it is now: in use, free, to see to or out of use.
- Week: machines down, days across, with who has each one.
- To see to: machines to clean, to fill up or to repair, the next one that is needed first, and bookings that cannot take place as they stand.
STYLE: ${STYLES.machines}
FEATURES:
- Add machines with where each stands, how much fits in, and whether it has to be cleaned after it was used
- Find a machine that is free from a time on and for how long, and book it with one press
- Book by pressing a free time in a machine's line, and repeat a booking for the next weeks
- Change a booking and the same one on all later weeks at once, or remove the later ones when it ends
- Say with one press that a machine is ready, is free early, has to be cleaned, has something missing or is out of use
- Copy a week to the week after, and copy a week as text
RULES:
- A machine has one booking at a time: a second one is refused, and names another one of the same kind that is free then. When two people booked at once, the first stays and the other shows under To see to.
- What somebody says about a machine is a record of its own, so people who may only add can say it. The last word counts.
- A machine to clean after each use needs it once a booking is over, until somebody says that it is ready.
- A machine out of use takes no booking before the day it is expected back. Bookings it had show under To see to.
- Everybody who uses the app can read every booking, and the page says so. The name of a patient never belongs here.
STATES:
- Day: opens with four example machines. Without a machine: Start with the machines you share.
- To see to: Every machine is ready. Week: a dash where a machine is free.
MINI: tables machines, uses (called bookings) and marks (what somebody said about a machine), both belong to a machine, shared with the workspace from the line at the top. starts is a date with a time, so bookings stand on Schedule. The widget (one's own next machine, or the machines to see to) and the reminders (ten minutes before one's own booking) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the machine Microscope, cleaned after each use. Book it tomorrow from 9 to 10 for Cell count: it stands in the line of Microscope.
2. Book Microscope tomorrow from 9:30 to 10:30: it is refused, and says that Cell count has it.
3. Press Out of use in Microscope: Cell count shows under To see to. Press It is ready: it is gone from there.
4. Repeat Cell count for 4 weeks: it is there in each of them. Close and open the app: all is still there.`;

export default {
  id: "machines", name: "Shared machines", icon: "tools", html, plan,
  description: "Who has which machine and when, a free one when it is needed, and the machines somebody has to see to.",
} satisfies ReadyPage;
