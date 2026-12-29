import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./roadmap.html?raw";

const plan = `APP: Product roadmap - From what a customer asks for, through the roadmap and a release, to the day somebody tells them it is there.
FOR: A product team: people who talk to customers write down what they ask for, somebody decides what comes when, and the ones who build say what is finished.
VIEWS:
- Requests: what customers asked for, in their words. What belongs to no idea yet stands first.
- Roadmap: ideas to decide, then Now, Next and Later side by side, then Not now with why. One idea opens with who asked for it.
- Releases: the next one with its day, what is in it and how far it is, then all of them.
- To tell: everybody who asked for something that is out, or that is not for now, and has not heard it.
STYLE: ${STYLES.roadmap}
FEATURES:
- A request goes with an idea in one press; the one whose words fit best is offered first, or it becomes a new idea
- Each idea shows how many ask for it, and the most asked for stands first
- It is out: what is finished is out, and what is not goes into the next release
- Release notes as text, and a message for each customer to copy
- Ideas from the team's Bugs and feedback come over in one press, where the person allows it
- What was decided to build in User research comes over in one press too, and the idea opens there
RULES:
- A request whose idea was removed is to sort again; nothing a customer said is lost with an idea.
- How many ask for an idea counts its requests, and the number written on one.
- Not now asks why. The message to a customer never has that reason in it.
- Told is kept for each request and each answer: when an idea that was not for now comes out after all, its customers are told again.
STATES:
- Requests: opens with examples. All sorted: Nothing to sort.
- Releases: without any, No release yet.
- To tell: Nobody to tell.
MINI: tables items, asks (each may go with one idea) and releases, shared with the workspace from the line at the top. Comments and handing over come from Mini. Nothing is sent by the app. The widget (the next release) and the reminders (nine in the morning on the day before one) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Write down a request, Export to Excel from Lund Plumbing, and make a new idea of it: Requests says Nothing to sort, and the idea has one who asks for it.
2. Plan a release for the week after next and put the idea in it, then tick it as finished: it says 1 of 1 finished.
3. Press It is out: the idea is Live, and To tell has Lund Plumbing. Press Told: nobody is left to tell. Close and open the app: all is still there.`;

export default {
  id: "roadmap", name: "Product roadmap", icon: "target", html: together(html), plan,
  description: "What customers ask for, what comes when, what is in each release, and who to tell when it is out.",
} satisfies ReadyPage;
