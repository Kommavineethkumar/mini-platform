import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./courses.html?raw";

const plan = `APP: Courses - The next dates of each course, who comes, and what they thought.
FOR: A training team, or whoever plans courses for others: a few people who plan and teach, and many who sign up now and then.
VIEWS:
- Dates: what one is signed up for first, then every date to come with who teaches, its places and Sign me up.
- After: what one is asked to say about a course one was at, then every date that is over with who came and what they thought; Only mine leaves what one taught or was at.
- All courses: each course with its next dates, who waits for one, how useful it was and what should change.
- People: whose course runs out soon, then everybody with what they did and until when it is good.
STYLE: ${STYLES.courses}
FEATURES:
- Sign up with one press and Undo; I can't come gives the place back. When it is full there is a waiting list, and the first on it has the place that comes free
- I want to come, for a course with no free date; the next date puts everybody who waits on its list with one press
- Say who came, one by one or everybody at once, also somebody who was not on the list
- One answer a person about how useful it was, what was good and what should change; what should change is ticked off with its course
- Call a date off, with a message to copy; whoever was on it waits for the next one
- When a date moves, whoever signed up for the old one sees it at the top and says That suits me too or I can't come; the others see who is still to ask, with a message to copy
- For a course that is good for some months: who has to do it again, and one press to sign them up
- The same date on another day, the list of a date as text, and all dates as text for a mail
RULES:
- Places go to whoever signed up first. Two people who take the last place at the same time are both on the list, and the second waits.
- Nobody counts twice for one date. The same person teaching, or the same room, twice at one time says so, and so does a date while one is at another. Whoever teaches a date is not asked to sign up for it.
- A date is over at its end, or two hours after its start when it has none.
- A course is good from the last date somebody came to.
STATES:
- Dates: opens with examples. Without a date: No dates yet.
- After: Nothing is over yet.
MINI: tables courses, sessions (each belongs to a course), signups and feedback (each belongs to a session) and wishes (each belongs to a course), shared with the workspace from the line at the top. Comments and handing over come from Mini. Everybody who uses the app can read names and answers, and it says so. The widget (one's own next dates, or the ones with free places) and the reminders (the evening before, who came, what one thought, and a month before something runs out) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the course First aid, good for 24 months, and a date next week with 1 place. Press Sign me up: one's name is on it and it stands at the top.
2. Add the name Sam Lee to the same date: Sam is on the waiting list. Press I can't come: Sam has the place. Undo takes it back.
3. Close and open the app: all is still there.`;

export default {
  id: "courses", name: "Courses", icon: "school", html: together(html), plan,
  description: "The next dates of each course, who comes, and what they thought.",
} satisfies ReadyPage;
