import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./jobs.html?raw";

const plan = `APP: Field jobs - Who goes where, what was done there, and what the next shift goes on with.
FOR: A team that works at customers from vans, in shifts: whoever plans the day, whoever stands at the door, and whoever comes after.
VIEWS:
- Today: what is still open from before, then the jobs of each person by time, and those that nobody has.
- Next days: the jobs to come by day, and those without a day.
- Left to do: every job somebody left before it was finished, with what is left to do and the photos. All of it can be copied as text.
- Finished: jobs that are done, to search by job, customer, address or part.
- A job, pressed in any list: customer, address, what to know, the parts used and everything that happened there with photos.
STYLE: ${STYLES.jobs}
FEATURES:
- Say I am here with one press, then Done or Not finished with what was done, what is left and photos
- Take a job nobody has, or go on with one that is not finished
- Write down each part with the van or shelf it came from; the last one is remembered
- See when one person has two jobs at the same time, and how long people were at a job
RULES:
- What people say at a job is an entry of its own. Two at one job, or somebody without a connection, never write over each other, and somebody who may only add can do a whole day's work.
- A job is done when somebody says so there, or when it is ticked as done. It is not finished when the last one who left it said what is left to do.
- Whoever says Done ends it for everybody who is there.
- Door codes and passwords do not belong in a job.
STATES:
- Today: opens with examples. Without a job: Add the first job.
- Left to do: When somebody leaves a job that is not finished, what is left to do stands here.
MINI: tables jobs, logs (what people said, each belongs to a job) and parts (each belongs to a job), shared with the workspace from the line at the top. The customer, the part and the van are records of the person's other apps where they have them, else a name. at and on are text, so only the day of a job stands on Schedule. The widget (the jobs of today) and the reminders (half an hour before one's own job, and four hours after one arrived) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press New job, write Mend the gate for today with one's own name: it stands under Today with Not started.
2. Press I am here: it says who is there since when. Press Not finished, and write Paint it: Left to do shows it with Paint it.
3. Open it, add a part and a note with a photo: both stand on the job.
4. Press Done: it is gone from Today and Left to do, and stands under Finished. Close and open the app: all is still there.`;

export default {
  id: "jobs", name: "Field jobs", icon: "tools", html: together(html), plan,
  description: "Who goes where, what was done there, and what the next shift goes on with.",
} satisfies ReadyPage;
