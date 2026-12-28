import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./notices.html?raw";

const plan = `APP: Notices - What everybody should know, and who has read it.
FOR: A school, a club, a group of volunteers or a team: a few people who tell the others something, and many who look in now and then.
VIEWS:
- Up now: what one has not read yet first, large, each with I have read it or the answers to choose from. Then what one has read.
- Taken down: what is over, with how many read it and what they answered.
STYLE: ${STYLES.notices}
FEATURES:
- Write a notice with its last day, and keep one at the top
- Ask something with answers of one's own (Yes, No, Not sure yet) and see how many said what
- Say with one press that one has read it, or all of them after some weeks away
- See who has read it and who has not yet, and copy a reminder with their names for a chat or a mail
- Change a notice and ask everybody to read it again
- Take one down, and put it up again
RULES:
- A notice is new for everybody but who wrote it, until they say that they have read it or answer it.
- Each person has one record of what they have read and answered, so two people never write over each other and somebody who may only add can say it too.
- Somebody who may only look has it out of the way with one press. Only they see that.
- The last day is part of the notice: after it the notice is taken down by itself. Without one it stays.
- Everybody who uses the app can see who has read what and what they answered, and the page says so.
STATES:
- Up now: opens with examples. Without a notice: What should everybody know? With everything read: You have read everything.
- Taken down: Nothing is taken down yet.
MINI: tables notices and readers, shared with the workspace from the line at the top. Comments come from Mini. The widget (how many notices one has not read, and which) and the reminders (at nine on the last day of a question one has not answered) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press New notice, write The gate is locked at eight and save: it stands under Up now.
2. Somebody else opens the app: it says 1 notice for you to read. They press I have read it, and whoever wrote it sees their name.
3. Write Who can bring a cake? with the answers Yes, No: a press on Yes counts, and a press on No changes it.
4. Close and open the app: all is still there.`;

export default {
  id: "notices", name: "Notices", icon: "news", html: together(html), plan,
  description: "What everybody should know, and who has read it.",
} satisfies ReadyPage;
