import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./till.html?raw";

const plan = `APP: Market till - Adds up a sale, works out the change and keeps the day's takings for a small stall or a school fair.
FOR: People who sell at a market, a fair or a school event and take cash or card at the table.
VIEWS:
- Till: the products as large buttons, and the slip with the sale, the discount, the total and the change.
- Takings: one day at a time, by payment and by product, with every sale and all other days.
- Products: add, edit, order and remove what you sell, and pick the currency.
STYLE: ${STYLES.till}
FEATURES:
- Press a product to add it, change amounts on the slip, or sell something else once with its own price
- A discount in per cent or as an amount
- Notes to press for the money given, and the change to give in large figures
- Paid by cash or by card
- Products with a price, a colour and a count of how many are left, if you want one
- Takings of each day by payment and by product, and any sale can be taken back
- 33 currencies with their own notes
- The keys 1 to 9 add the first nine products
RULES:
- To pay = the sum of price x amount, less the discount, which is never more than the sum. Everything is rounded to whole cents.
- Notes add to the money given. With no money typed in, cash counts as paid exactly. Less than the total does not finish the sale.
- A finished sale takes its things from the count, and a sale taken back puts them there again.
- By product, a discount is shared over the things in that sale by what they cost.
STATES:
- Till: opens with example products, marked as such. Start my own removes them and the sales made with them.
- Till with no products: Nothing on the stall yet. Add what you sell, with a price.
- Takings: No sales on this day yet. Finish a sale, and what came in shows here.
MINI: products, sales and the open sale are in localStorage "app:products", "app:sales" and "app:sale", the currency in "app:currency". The widget (what was taken on the last day with a sale, cash and card) is saved in tellMini(), only from sales of the person's own products. All sums come from work().
DONE WHEN:
1. Start your own: add Tea for 2.50 with 10 of them. Press it three times: to pay is 7.50 and 7 are left.
2. Give 10 per cent off: to pay is 6.75. Press the note for 10: the change to give is 3.25. Finish the sale.
3. Takings shows 6.75 in cash and 3 Tea. Take the sale back: Tea has 10 again. Undo brings the sale back.`;

export default {
  id: "till", name: "Market till", icon: "shop", html, plan,
  description: "Adds up a sale, works out the change and keeps the day's takings for a small stall or a school fair.",
} satisfies ReadyPage;
