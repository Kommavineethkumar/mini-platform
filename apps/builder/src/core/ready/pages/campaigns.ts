import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./campaigns.html?raw";

const plan = `APP: Campaigns - What goes out, who said yes to it, and what it brought.
FOR: A marketing team: somebody leads a campaign, others write, film and draw, and somebody has to say yes before anything goes out.
VIEWS:
- Pieces: everything that goes out by how far it is, for all campaigns or one, and beside it one piece with its newest draft, who has to say yes, and the drafts before it.
- Calendar: the month with every piece on its day, and the ones without a day below.
- To do: what to change, what to read and say yes to, what to put out, what to make, and what waits for its day.
- Pictures: pictures and files everybody may use, who made them, until when, and which pieces use them.
- Campaigns: each with who leads it, its days, and what it brought against what it should bring.
STYLE: ${STYLES.campaigns}
FEATURES:
- Add a campaign with who leads it, what every piece says and how many sign-ups, visits or sales it should bring
- Add a piece with where and when it goes out, who makes it, and one or two people who have to say yes
- Write a draft with words, a picture from the shared ones, files or a link; the next draft starts from the one before it
- Say yes to a draft, or what should change. Two people can answer at once
- Move a piece to another day in the calendar, and press a day to add one
- Copy the words when it is time, say that it is out, and write what it brought
- Start the same campaign again: the pieces and people come along, and the days move with the first one
- Undo on every step
RULES:
- This app posts and sends nothing. It says what is ready, and keeps that it went out.
- A yes is for exactly the draft that was read. Once the draft is changed, or there is a new one, it is asked for again.
- A piece is ready when everybody who was asked said yes. With nobody named, one yes will do.
- The last word of each person counts. Somebody else can write an answer down, and it says who did.
- A picture that may not be used on the day of a piece says so in red, and so does one that is still out after its last day.
- A piece that went out without its yes says so.
STATES:
- Pieces: opens with an example campaign of five pieces. Without a campaign: No campaign yet.
- To do: Everything is out.
MINI: tables campaigns, pieces (each belongs to a campaign), drafts (each belongs to a piece, with a picture and files), answers (each belongs to a draft) and pictures, shared with the workspace from the line at the top. Answers are records of their own, so people who may only add can say yes. Comments and handing over come from Mini. The widget (what waits for the person) and the reminders (nine in the morning of the day something goes out, and of the last day its picture may be used) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the campaign Winter menu, then the piece The menu is here with Ana Costa to say yes: it stands under To make. Write the first draft: it reads Ana Costa has to say yes.
2. Change something, with what should change: it reads To change. Write a new draft and say yes for Ana Costa: it reads Ready to go out. Change the words of the draft: it asks for the yes again.
3. Say yes again and press It is out: it stands under Out. Write that it brought 120: the campaign counts them. Close and open the app: all is still there.`;

export default {
  id: "campaigns", name: "Campaigns", icon: "announce", html: together(html), plan,
  description: "What goes out, who said yes to it, and what it brought.",
} satisfies ReadyPage;
