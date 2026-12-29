import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./matches.html?raw";

const plan = `APP: Matches - Who plays in the next match, who drives, and who brings the kit.
FOR: A sports club with one team or several: players, parents who answer for their children, and one or two people who pick each team.
VIEWS:
- Next matches: every match to come, and the open one with one's own answer, who can play, the lifts, and the kit.
- Played: the results of the last matches, and how often each person played.
STYLE: ${STYLES.matches}
FEATURES:
- Add a match with its team, when to meet, when it starts, where, how many players it takes and who picks the team
- Say Can play, Not sure or Can't play with one press, also for one's child, with Undo
- Tick who is in the team, with how many of the last five matches each of them played
- Say who drives and how many seats are free; take a seat, or say that one needs a lift
- Take a job such as washing the shirts; the next match of the team starts with the same jobs and no names on them
- Call a match off, copy a match or a reminder as text for a chat, and write down the result
- Show one team only
RULES:
- The last thing somebody said counts. When the time or the place of a match changes, whoever said yes is asked again.
- Seats go to whoever asked first. When a car is full or gone, the others are without a lift and shown so.
- A match is over three hours after it starts, or once it has a result.
- Nobody has to say why they can't play, and nothing about health is kept.
STATES:
- Next matches: opens with example matches. Without one: No match to come. A match that is called off says so and asks nothing.
- Played: Nothing played yet.
MINI: tables matches, answers, picks, cars, rides and jobs (each of the others belongs to a match), shared with the workspace from the line at the top. Comments and handing over come from Mini. mini.records("member") reads the members of another app, once the person allows it: those whose group is called as the team stand under No answer yet. Everybody who uses the app can read the names, so nothing private belongs beside them. The widget (the next matches with one's own answer) and the reminders (the evening before for whoever plays, drives or has a job, three days before for whoever has not answered, two days before for whoever picks a team with too few players) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the match Blue v Red for next week with 2 players and press Can play: it says 1 of 2 can play and 1 more needed.
2. Add a car with 1 seat, then two people who need a lift: one gets the seat with Find a seat, the other stays under Without a lift.
3. Change the time of the match: it asks for one's answer again.
4. Close and open the app: all is still there.`;

export default {
  id: "matches", name: "Matches", icon: "trophy", html: together(html), plan,
  description: "Who plays in the next match, who drives, and who brings the kit.",
} satisfies ReadyPage;
