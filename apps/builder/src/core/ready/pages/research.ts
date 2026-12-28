import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./research.html?raw";

const plan = `APP: User research - What people told you, what it means, and what you build from it.
FOR: A few people who talk to customers or users and then decide together what to build: whoever asks, whoever builds, and whoever decides.
VIEWS:
- Interviews: everybody you talk to for a question, by what is still to do, and beside it one person with what they said, a line for each thing.
- Findings: what several people said, the most said first, with their words and the ideas for it. What belongs to no finding yet stands on top.
- What to build: every open idea with its votes, and what was decided, with why.
STYLE: ${STYLES.research}
FEATURES:
- Add a question with who looks after it, how many people to talk to, a date and what to ask everybody
- Plan each interview with who talks to them, when and where
- Write down one thing at a time while they talk; two people can write at once
- Put each thing under a finding, or make a new finding from it
- See how many of the people said each finding, with their own words
- Give up to three votes to the open ideas, and take a vote back
- Decide Build it, Later or Not now with why, then say when it is out and tick off that the people who asked for it know
- An idea taken over into Product roadmap says here where it stands, where the person allows it
- Copy the findings and decisions as text
RULES:
- A person who says the same thing twice counts once.
- Each person has three votes for the open ideas of a question. A vote is free again when its idea is decided.
- How the others voted shows after one's own first vote, or with Show the votes. It is a help to think for oneself and no lock.
- What was said stays when its finding is removed, and is not sorted again.
STATES:
- Opens with an example question, four interviews, two findings and three ideas. Without a question: What do you want to find out?
- What to build without an idea: Add ideas to your findings. Then everybody votes here.
MINI: tables studies (the questions), talks (the interviews, each belongs to a question), notes (what was said, each belongs to an interview and maybe a finding), findings, ideas and votes, shared with the workspace from the line at the top. Comments and handing over come from Mini. A first name or a number is enough for whoever you talk to, and nothing about health or money belongs here: everyone who uses the app can read it. The widget (one's own interviews and missing votes) and the reminders (half an hour before one's own interview, and once it is over) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the question Why do people leave, then the interview Sam. Add two things Sam said: Sam stands under Done with 2 things.
2. Make a new finding from the first one: it reads 1 of 1 person said it. Add an idea to it.
3. Under What to build, vote for the idea: You have 2 votes left. Decide Build it without a reason: it asks for one. With a reason it is under Build it, and Undo takes it back. Close and open the app: all is still there.`;

export default {
  id: "research", name: "User research", icon: "science", html: together(html), plan,
  description: "What people told you, what it means, and what you build from it.",
} satisfies ReadyPage;
