import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./legal.html?raw";

const plan = `APP: Contract desk - From what somebody asks for to the signed copy, and the last day to cancel.
FOR: A company with one or two people who look after contracts, or a legal team: those who need a contract, those who have to say yes to it, and whoever looks after it all.
VIEWS:
- Under way: every contract that is not signed, by what has to happen next, with one open: what we want, what comes next, who has to say yes to this draft, and all drafts with their documents.
- To do: what waits for the person here first: a yes, the next step of a contract, one to keep or cancel, and what was promised and is due.
- Signed: what runs, with the signed copy, the last day to cancel, and what we promised.
STYLE: ${STYLES.legal}
FEATURES:
- Ask for a contract: what it is for, with whom, by when, and what we must not agree to
- Add our draft or the one they sent, as a document or a link, and what changed
- Ask several people for a yes at once; each says yes, or not yet and what has to change
- It is sent, they agree, or they want changes, with what they said and the day an answer is due
- Keep the signed copy with its last day and the days of notice; the app works out the last day to cancel
- Keep or cancel before that day, copy the notice, and say until when it goes on
- Copy a mail for the other company, or the whole record: every draft and who said yes to which
RULES:
- A yes is for one draft. A new draft needs its own, and the same people are asked again with one press.
- Everybody answers for themselves. For somebody who is not in the team, whoever looks after contracts writes the answer down, and it says so.
- What somebody said last counts. An answer is a record of its own, so two people can answer at once.
- The app signs and sends nothing.
- Everybody who can open the app can read every contract in it, and the page says so.
STATES:
- Under way: opens with examples. When there is nothing: Nothing under way.
- To do: Nothing waits for you at the moment.
- Signed: Nothing signed yet.
MINI: tables contracts, drafts (each of a contract), asks (each for a draft), answers (each to an ask) and duties (each of a contract), shared with the workspace from the line at the top. Comments and handing over come from Mini. The widget (what waits for the person here) and the reminders are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press Ask for a contract, write what it is for and with whom, and save: it is under To draft.
2. Press Add a draft with a document or a link, then Ask for a yes from two people: it waits for both. After both say yes it is under To send.
3. Press It is sent, They agree, then It is signed with the last day and the days of notice: it is under Signed with the last day to cancel. Close and open the app: all is still there.`;

export default {
  id: "legal", name: "Contract desk", icon: "scales", html: together(html), plan,
  description: "From what somebody asks for to the signed copy, and the last day to cancel.",
} satisfies ReadyPage;
