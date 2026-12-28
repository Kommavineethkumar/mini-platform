import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./access.html?raw";

const plan = `APP: Access desk - Who has what, who said yes, and whether it is still right.
FOR: Whoever looks after systems, keys and devices in a team, those who say yes for one, and everybody who needs one.
VIEWS:
- Requests: what waits for a yes, those for the person here first; what to give or take away by hand; and what was answered.
- Who has what: by person or by system, a list beside the one that is picked, with a search.
- Review: all that people have, line by line, for the one who says yes to keep or take away, with how many are left. Below it the earlier reviews.
STYLE: ${STYLES.access}
FEATURES:
- Ask for access for oneself or somebody else, with what for and until when
- Approve with one press, or send back with a reason; the one who asked changes it and asks again
- The one who says yes can be asked in their inbox, and answer there
- What was approved goes on a list to do by hand, with how to do it, and is then on the list of the person
- Somebody is leaving: all they have goes on the list to take away, with one Undo
- A review of everything with a last day, Keep or Take away for each line, and a text of it to copy
RULES:
- Nobody says yes to what they ask for or get, and nobody keeps their own line in a review. Where the owner of a system asks, somebody else answers.
- When the owner is away somebody else can answer for them. It is kept under the name of the one who did.
- What is past its last day goes on the list to take away by itself.
- A review looks at what people had on the day it began. It can be finished when every line is answered.
- An answer is only given with its own button or in the inbox. Moving the task of a request on the Board does not answer it; its yes or no "done" goes with that task.
- The app keeps the list. It gives and takes away nothing in the systems themselves.
STATES:
- Requests: opens with examples. When there is nothing: Nobody has asked yet.
- Who has what: Nobody has anything yet, or No system is listed yet.
- Review: when none is going on it says what one is and starts it.
MINI: tables systems, access and asks (each for a system), reviews, and checks (the answers in a review), shared with the workspace from the line at the top. Comments and handing over come from Mini. The widget (what waits for one's yes) and the reminders are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press Ask for access, choose a system, write who needs it and what for, and save: it is under Waiting for a yes with the name of who says yes.
2. As somebody else press Approve, then It is set up: Who has what shows the person with it from today.
3. Press Start a review and save, then Keep or Take away on each line: the number left goes down, and Finish the review puts it under Earlier reviews. Close and open the app: all is still there.`;

export default {
  id: "access", name: "Access desk", icon: "key", html: together(html), plan,
  description: "Who has what, who said yes, and whether it is still right.",
} satisfies ReadyPage;
