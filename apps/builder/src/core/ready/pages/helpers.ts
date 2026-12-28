import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./helpers.html?raw";

const plan = `APP: Helpers - What there is to do, how many people it takes, and who comes.
FOR: A school, a club, a charity or neighbours: a few people who plan, and many who help now and then and look in once a month.
VIEWS:
- Help wanted: what one said yes to oneself first, then every job to come day by day, with a place for each person who is needed.
- Who helped: a thank you to everybody of the last twelve months, and what is over, to plan it again.
STYLE: ${STYLES.helpers}
FEATURES:
- Add a job with its day, start and end, how many people, where, who to ask and what it is for
- I can help puts one's own name down with one press, with Undo; I can't come gives the place back and says so
- Whoever says yes when all places are taken is in reserve, and has the place once somebody cannot come
- Add the name of somebody who does not use the app
- Show only what still needs people, or only what is for one thing (Summer fair), and copy it as text for a chat or a mail
- The same job again on another day, or everything of a past event on new days, with nobody on it yet
RULES:
- Places go to whoever said yes first. Two people who take the last place at the same time are both on the list, and the second is in reserve.
- Nobody counts twice for one job. A job at the same time as one that somebody said yes to says so.
- A job is over at its end, or two hours after its start when it has none. Then its helpers stand under Who helped, by name and never by who did most.
STATES:
- Help wanted: opens with an example fair. Without a job: Nothing needs a hand yet. With enough people everywhere: Everything has enough people.
- Who helped: Nothing is over yet.
MINI: tables jobs and names (each belongs to a job), shared with the workspace from the line at the top. Comments and handing over come from Mini. Everybody who uses the app can read the names, so nothing private belongs beside them. The widget (what one helps with next, or where people are needed) and the reminders (the evening before one's own jobs, and two days before for whoever looks after a job that still needs people) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the job Cake stall for next week with 1 person: it says 1 more person is needed. Press I can help: one's name is on it and it stands at the top under You help next.
2. Add the name Sam Lee to the same job: Sam is in reserve. Press I can't come: Sam has the place. Undo takes it back.
3. Close and open the app: all is still there.`;

export default {
  id: "helpers", name: "Helpers", icon: "heart", html: together(html), plan,
  description: "What there is to do, how many people it takes, and who comes.",
} satisfies ReadyPage;
