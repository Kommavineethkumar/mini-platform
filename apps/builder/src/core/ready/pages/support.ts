import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./support.html?raw";

const plan = `APP: Support - What people ask you: who answers, what was said, and the answers worth keeping.
FOR: A few people who answer customers, members or tenants together, and must not answer twice or forget one.
VIEWS:
- Requests: who waits for an answer, the longest first, beside the one that is open with all that was said and a box to reply in.
- Saved answers: the good ones, with what they are about, how often they are used and who knows about it.
- Trends: how many came in, how soon the first reply went out, what they are about and which answers are used most.
STYLE: ${STYLES.support}
FEATURES:
- Take a request that nobody has with one press; the first reply takes it too
- A reply is copied to paste where the person wrote, and kept; what they write back is written down in the same place
- A saved answer that fits is offered above the box, and {name} in it becomes their first name
- Whoever writes a reply is told when somebody else has the request, or replied first
- A picture or file they sent stands under their words
- Save a reply as an answer, so that everybody can use it
- A day to look at a request again: it comes first under Waiting on that day, with a reminder
- Copy the numbers of the week for a meeting, without names
RULES:
- A request is To answer, Waiting for them or Done. A reply moves it to Waiting for them, their words move it back to To answer, and Copy and finish ends it.
- It waits since their last words. More than a day is shown in red, and four hours when it cannot wait.
- Mini does not send the reply, and the page says so.
- Trends count whole days. The time to a first reply is the middle one, so that one long wait does not hide the rest.
STATES:
- Requests: opens with examples. When nobody waits: Nobody waits for an answer.
- Saved answers: Press Save as an answer under a good reply, or write one here.
- Trends: zeros and a line of what is counted.
MINI: tables requests, answers and messages (each belongs to a request), shared with the workspace from the line at the top. Comments for the team and handing over come from Mini. The widget (who waits) and the reminders are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press New request, write Where is my parcel? from Lena Moss and save: it is open, and To answer counts it.
2. Write a reply and press Copy reply: it is under what was said, and the request is under Waiting. Press Save as an answer and save: it is in Saved answers, used once.
3. Press They wrote back, write their words and keep them: it is under To answer again. Press Copy and finish after a last reply: it is under Finished, and Trends counts it. Close and open the app: all is still there.`;

export default {
  id: "support", name: "Support", icon: "support", html: together(html), plan,
  description: "What people ask you: who answers, what was said, and the answers worth keeping.",
} satisfies ReadyPage;
