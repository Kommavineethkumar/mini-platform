import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./split.html?raw";

const plan = `APP: Shared costs - Keeps who paid what on a trip or at home, and says who gives what to whom so all are even.
FOR: Friends on a trip, flatmates and families who take turns to pay.
VIEWS:
- Costs: add a cost with who paid and who shares it, every cost by day, and a bar for each person that shows who is ahead.
- Get even: the few payments that settle everything, each with a button for when it is paid.
- People: who is in, the name of the trip or home, and its currency.
STYLE: ${STYLES.split}
FEATURES:
- A cost can be shared by everyone or by some, and can be changed or removed later
- Not the same for each: type the parts that are known, and the others share the rest
- Bars from the middle: to the right gets money back, to the left still owes
- Few payments instead of everyone paying everyone, and a payment that is made counts at once, also one of another amount
- Several trips or homes, each with its own people and currency
- The result as text to send to the others
RULES:
- A cost is shared equally by the ones picked, but for parts that were typed. The parts never come to more or less than the cost. Coins that cannot be shared go to a different person each time, so the parts always add up.
- Ahead = what someone paid - their parts. All of them together are 0.
- Someone who is part of a cost cannot be removed until that cost is changed or removed.
STATES:
- Costs: opens with an example weekend, marked as one. Without people it asks who is in, and without costs it says to add the first one.
- Get even: All is even, when nobody owes anything.
MINI: everything is in localStorage "app:groups", with amounts in the smallest coin. The widget (the total and the payments) is saved in keep(), never from the example. standing() and payments() give all sums.
DONE WHEN:
1. Add three people and one cost of 100 paid by the first and shared by all. The bars say gets 66.67 or 66.66 and owes 33.33 or 33.34.
2. Open Get even: two payments to the first person. Press Paid on both, and it says all is even.
3. Close and open the app: the people, the cost and both payments are still there.`;

export default {
  id: "split", name: "Shared costs", icon: "users", html, plan,
  description: "Keeps who paid what on a trip or at home, and says who gives what to whom.",
} satisfies ReadyPage;
