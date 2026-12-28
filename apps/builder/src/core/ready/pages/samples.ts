import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./samples.html?raw";

const plan = `APP: Lab samples - Every sample from the door to the report: what to measure in it, the values, and who checked them.
FOR: A small lab or a workshop of three to fifteen people who measure water, food, soil, parts or anything else for others. One takes samples in, several measure, and somebody else checks each value before it goes out.
VIEWS:
- Samples: every sample by how far it is, the first due on top, beside the open one with its measurements, values and checks.
- To measure: what is still to measure, by kind of measurement, with a box for each value.
- To check: values nobody else has looked at yet, beside what is normal and what it was last time.
- What we measure: the measurements done often, with their unit, what is normal, and how to do them.
STYLE: ${STYLES.samples}
FEATURES:
- Add a sample with the next free number, where it comes from, when the results are due and where it is kept
- Choose what to measure in it with one press each, and add another like it with the same measurements
- Type a value and press Enter to go on to the next sample
- See at once when a value is outside what is normal
- Say Fine to a value, or Measure again with why
- Copy the results of a sample as text, say that they are sent, and later that it is thrown away
RULES:
- A number is given once. When two people without a connection gave the same one, the later sample says so and takes the next number with one press.
- Whoever measured a value cannot check it. Somebody who works alone can.
- A value somebody has looked at is never written over: it is measured again, and both values stay.
- A check counts for the value it was made for. A value corrected after that waits for a check again.
- What is normal is kept with each measurement, so a change later leaves old results as they were.
- Results that are not complete say so in the text.
- Everybody who uses the app can read all of it, and the page says so. The name of a patient never belongs here.
STATES:
- Samples: opens with four example samples. Without one: Add your first sample. Search without a hit: Nothing fits those words.
- To measure: Nothing to measure. To check: Every value is checked. What we measure: says what to add.
MINI: tables samples, methods, tests (called measurements), results (values) and checks, each value and each check a record of its own, shared with the workspace from the line at the top. due is a date, so samples stand on Schedule. The widget (what one has to measure, and what waits for a check) and the reminders (in the morning of the day results are due) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the sample S-0001, Tap water. Add pH with normal from 6.5 to 8.5 under What we measure, and press pH in S-0001: it stands under To measure.
2. Type 9.1 for it and press Enter: it says Above 8.5, and stands under To check.
3. Press Measure again with a reason, then type 7.2: both values are there, and it waits for a check.
4. Press Fine: S-0001 is ready to send. Close and open the app: all is still there.`;

export default {
  id: "samples", name: "Lab samples", icon: "science", html: together(html), plan,
  description: "Every sample from the door to the report: what to measure in it, the values, and who checked them.",
} satisfies ReadyPage;
