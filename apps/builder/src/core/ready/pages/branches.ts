import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./branches.html?raw";

const plan = `APP: Branch stock - What each branch of a shop has, what is on its way between them, and what is running low.
FOR: A shop with several branches, or a warehouse with its vans. Whoever works in one writes down what comes in, goes out and is sent; whoever runs them sees all branches side by side. A team with one place uses it too, such as an office with a supply cupboard.
VIEWS:
- Stock: every item with how many each branch has, what is on its way, and all of it together. One branch can be chosen, and is remembered. Above it, what to use first: lots within 30 days of their use-by date, or past it.
- Running low: what is low in each branch, which branch can spare some, and what has to be ordered from whom.
- On the way: what one branch sent another and nobody has taken in yet, and what did not arrive as sent.
- History: everything that was written down, newest first, with who and when.
STYLE: ${STYLES.branches}
FEATURES:
- Add branches with who runs them, and items with the number that counts as low and who to order them from
- Write down what came in, went out, is sent to another branch or was counted, for many items at once, with Undo
- Take in what another branch sent with one press, or say that another amount arrived
- Send what is low from the branch that can spare most
- Count the shelves: what is typed is right from then on, and the history says how far off it was
- Keep use-by dates for the items that have one: the date is asked when they come in, goes along when they are sent, and what is near its date can be taken out or thrown away with one press
- Copy what to order as text, by who to order it from
- Take off with one press the parts that were used on jobs in another app, such as Field jobs, with the van or shelf each one came from
RULES:
- How many there are is worked out from the entries and kept nowhere, so two people can write at once and nothing is lost. Somebody who may only add can do a whole day's work.
- What was sent is in neither branch until somebody takes it in. When two people take in the same, the first counts.
- A part used on a job is taken off once, whoever presses first. What was counted after it was used stays as counted.
- A count says how many there are from then on. Later entries go on from it.
- An item is low in a branch when it has as many as its low number, or fewer. It has to be ordered when no branch can spare any and what is on the way is not enough.
- With one branch there is no column for all branches or for what is on the way, and no tab for it.
- The oldest lot is used first, so what is still here is of the lots that last longest. No lot is counted by itself.
- More can go out than was written down: the number is then below 0 and asks for a count.
STATES:
- Stock: opens with three example branches and four items. Without a branch: Start with your branches.
- Running low: Nothing is running low. On the way: Nothing is on the way.
MINI: tables branches, items, moves (the entries, each belongs to an item) and arrivals (each belongs to a move that was sent), shared with the workspace from the line at the top. on is text, so past entries do not stand on Schedule. The widget (what is low) and the reminders (two days after something was sent and has not arrived, and a week before a use-by date for whoever runs the branch) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the branches North and South and the item Tea, low at 5. Write down that 20 came in at North: North has 20, and South is running low with 0.
2. Press Send some under Running low and type 8: North has 12, 8 are on the way, South still has 0.
3. Press It is here: South has 8 and nothing is on the way. Say Another amount next time, with 6: the history says 2 missing.
4. Count 10 at North: it has 10, and the history says 2 fewer than written down. Close and open the app: all is still there.
5. Tick that Milk has a use-by date and let 6 come in with a date next week: it stands under Use these first.`;

export default {
  id: "branches", name: "Branch stock", icon: "box", html: together(html), plan,
  description: "What each branch has, what is on its way between them, and what is running low.",
} satisfies ReadyPage;
