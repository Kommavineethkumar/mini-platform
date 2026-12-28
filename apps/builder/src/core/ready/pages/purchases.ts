import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./purchases.html?raw";

const plan = `APP: Purchases - What we buy, who said yes, and whether the month adds up.
FOR: A small team without a purchasing system: everybody who needs something, whoever looks after a budget, and whoever closes the month.
VIEWS:
- Requests: what waits for a yes, those for the person here first, with what a yes leaves in the budget; what to buy; what is on its way; and what was sent back.
- Spent: one month with its total, each budget with what is spent, still to order and left, and all that was bought with its receipt.
- Month end: the list of what to do before the month is closed, with who and by when; what to look at first; and the months that are closed.
STYLE: ${STYLES.purchases}
FEATURES:
- Ask to buy something, with what it costs, from which budget and what for
- Approve with one press, or send back with a reason; the one who asked changes it and asks again
- It is ordered: what it cost in the end, with the receipt, counts in this month
- Add what was paid without asking, like a bill
- What has no receipt, has not arrived or still waits stands above the list for the end of the month
- Closing a month starts the next one with the same list, a month later, with one Undo
RULES:
- Nobody says yes to what they ask for. Where the owner of a budget asks, somebody else answers.
- When the owner is away somebody else can answer for them. It is kept under the name of the one who did.
- More money or another budget after the yes needs a new yes.
- A purchase counts in the month it is ordered in. Once that month is closed its amount stays, until somebody opens the month again.
- Everybody sees the same currency. The app keeps the list: it pays and orders nothing.
STATES:
- Requests: opens with examples. When there is nothing: Nothing is asked for.
- Spent: Nothing is bought in this month.
- Month end: before the first list it says what one is for and starts it.
MINI: tables budgets, buys (each from a budget), months, and steps (each for a month), shared with the workspace from the line at the top. Comments and handing over come from Mini. The widget (what waits for one's yes, or what is spent) and the reminders are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Press Ask to buy, name the budget and who says yes, write what it is and what it costs, and save: it is under Waiting for a yes.
2. As somebody else press Approve, then It is ordered with what it cost: Spent shows it in this month and less is left in the budget.
3. Press Start a list under Month end, tick every step, then Close the month: it is under Closed months and the next one has the same steps. Close and open the app: all is still there.`;

export default {
  id: "purchases", name: "Purchases", icon: "card", html: together(html), plan,
  description: "What we buy, who said yes, and whether the month adds up.",
} satisfies ReadyPage;
