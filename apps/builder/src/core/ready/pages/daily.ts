import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./daily.html?raw";

const plan = `APP: Daily numbers - What each branch of a shop took each day, and all of them together.
FOR: A shop with several branches. Somebody in each branch enters its day; whoever runs them sees the week of all branches in one table.
VIEWS:
- Week: branches down, days across, with the total of each, what is still to enter, and what people wrote. Earlier weeks are one press away.
- One branch: its days, newest first, with card, cash, how many sales, and who entered it.
- Last 8 weeks: the total of each branch, week by week, and how it compares with the week before.
STYLE: ${STYLES.daily}
FEATURES:
- Add branches with who runs them, what a good day brings in and the day they are closed
- Enter a day: by card, in cash, how many sales, and anything to know
- Press Enter in the table where a day is missing
- See days that reached what a good day brings in
- Copy the week as text
RULES:
- A branch has one entry for a day. When two people enter the same day at once, the first counts and both stand under Entered twice until one is removed.
- A week is compared on the days that are in both weeks, so a week that has just begun does not look bad.
- A day is missing when it is over or today, the branch is not closed on it, and the branch had its first entry before it.
- Amounts are plain numbers in the shop's own currency.
STATES:
- Week: opens with three example branches and two weeks. Without a branch: Start with your branches.
- One branch: Nothing is entered for this branch yet.
MINI: tables branches and days (each belongs to a branch), shared with the workspace from the line at the top. day is text, so past days do not stand on Schedule. Somebody who may only add can enter days and correct their own. The widget (what was taken today) and the reminders (at eight in the evening, for whoever runs a branch or chose it, while its day is not in) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the branches North and South. Enter 400 by card and 100 in cash for North today: North shows 500 for today and for the week, South says Enter.
2. Enter North again for today: it says that North already has numbers for today.
3. Press Enter for South and type 250 in cash: All shows 750 and nothing is still to enter. Close and open the app: all is still there.`;

export default {
  id: "daily", name: "Daily numbers", icon: "chart", html: together(html), plan,
  description: "What each branch took each day, what is still to enter, and all branches together.",
} satisfies ReadyPage;
