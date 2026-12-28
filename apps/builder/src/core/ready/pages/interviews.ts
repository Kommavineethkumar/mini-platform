import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./interviews.html?raw";

const plan = `APP: Interviews - Who talks to each candidate, what everybody thinks, and what is decided.
FOR: The people who hire somebody together. Whoever decides sees every answer; whoever talks to a candidate sees what is theirs.
VIEWS:
- Candidates: everybody who wants the job by how far they are, and beside it one candidate with the interviews, the answers and the decision.
- To do: answers that are missing, decisions, candidates to tell, and interviews to come or without a time.
- Jobs: each job with what is looked for, who decides, by when, and how many candidates are where.
STYLE: ${STYLES.interviews}
FEATURES:
- Add a job with who decides, how many people, a date and what is looked for
- Keep the CV and a link to the work of each candidate
- Give each candidate interviews: what it is about, who talks to them, when and where
- The next candidate gets the same interviews with one press, so everybody is asked about the same things
- After an interview say Strong yes, Yes, No or Strong no, with what speaks for them and what is in doubt
- Make an offer or say Not now, with why; then Hired or Said no, each with Undo
- Tick off that a candidate knows the decision
- Copy one candidate with every answer as text
RULES:
- What the others think stays closed on the screen until one's own answer is written. It is a help to think for oneself and no lock: the records can be read by everybody who uses the app.
- A candidate is Ready to decide when every interview has an answer. An offer before that is possible and says whose answer is missing.
- A job is filled when as many are hired as were looked for. Who still waits for an answer then stands under To do.
- Two interviews of the same person or candidate at the same time say so.
- Nobody is twice a candidate for the same job.
STATES:
- Candidates: opens with an example job and four candidates. Without a job: No job is open yet.
- To do: Everybody has answered, and every candidate knows.
MINI: tables jobs, candidates (each belongs to a job) and talks (the interviews, each belongs to a candidate), shared with the workspace from the line at the top. Comments and handing over come from Mini. Nothing about health, pay or papers belongs here: everyone who uses the app can read it. The widget (what waits for the person) and the reminders (half an hour before one's own interview, and once it is over) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the job Shop assistant, then the candidate Sam Lee with the interviews Selling and Working together: Sam Lee stands under Interviews with 2 to come.
2. Say Yes for one: it reads 1 answer, 1 to come. Say No for the other: Sam Lee is Ready to decide with 1 yes, 1 no.
3. Make an offer without a reason: it asks for one. With a reason the candidate is under Offer, and They said yes fills the job. Undo takes it back. Close and open the app: all is still there.`;

export default {
  id: "interviews", name: "Interviews", icon: "chat", html: together(html), plan,
  description: "Who talks to each candidate, what everybody thinks, and what is decided.",
} satisfies ReadyPage;
