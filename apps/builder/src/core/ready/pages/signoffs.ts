import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./signoffs.html?raw";

const plan = `APP: Sign-offs - What each client has seen, what they said, and what they signed off.
FOR: A team that makes things for clients: an agency, a studio, a print shop. Whoever looks after a client sees what waits for an answer; whoever makes something sees what to change.
VIEWS:
- Work: every piece by how far it is, for all clients or one, and beside it one piece with the newest picture, what comes next, the changes and all rounds.
- To do: changes to make, what somebody has to look at first, what to send, answers that are late, and what the clients have.
- Clients: each client with who looks after them, who signs off, how many rounds are in the price, and where their work stands.
STYLE: ${STYLES.signoffs}
FEATURES:
- Add a client with who looks after them, who signs off for them and how many rounds are in the price of a piece
- Add a piece of work with what they asked for, who makes it and the day it has to be signed off
- Show a round: a picture, a file or a link. A press shows it large, and steps through the rounds before it
- Somebody looks at it first, then it is sent, with a day for the answer
- Write down that the client signed it off, who said so and in which words, or what they want changed, one change on each line
- Tick off the changes, each with a person, and show the next round
- Copy a mail for the client, a reminder, the sign-off, or where all their work stands
- Undo on every step
RULES:
- Mini sends nothing to the client. The text is copied, and the app keeps that it went out and when the answer is due.
- A round has a picture, a file or a link. The newest round says how far the piece is.
- What a client answered is about what they saw: once a round went out its file and link stay, and anything else is the next round. One exchanged before that is looked at again.
- An answer that is late reads No answer yet and stands under To do for whoever looks after the client.
- A round counts once it was sent. With more than are in the price, the piece says how many more.
- The one who made a round is not the one who looks at it first, where the team is bigger than one: To do gives it to somebody else.
- What is copied for one client names no other client.
STATES:
- Work: opens with two example clients and four pieces. Without a client: No client yet.
- To do: Everything is signed off.
MINI: tables clients, pieces (each belongs to a client), rounds (each belongs to a piece, with a file field) and wishes (the changes, each belongs to a piece), shared with the workspace from the line at the top. Everybody who can open the app sees every client in it, and the page says so. Comments and handing over come from Mini. The widget (what waits for the person) and the reminders (nine in the morning of the day an answer is due, and of the day a piece has to be signed off) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the client Corner Cafe with 1 round in the price, then the piece Menu: it stands under To make. Show the first round with a link: it reads To look at first.
2. Fine to send, then It is sent: it reads With the client and 1 of 1 round used. They want changes, with two lines: 2 changes to make. Tick both off and show the next round.
3. Send that one too: it reads 1 round more than in the price. They signed it off: it reads Signed off by and the name. Undo takes it back. Close and open the app: all is still there.`;

export default {
  id: "signoffs", name: "Sign-offs", icon: "image", html: together(html), plan,
  description: "What each client has seen, what they said, and what they signed off.",
} satisfies ReadyPage;
