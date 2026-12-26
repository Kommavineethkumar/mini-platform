import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./price.html?raw";

const plan = `APP: Price calculator - Works out what to ask for something you make or sell, and what is left for you.
FOR: People who make or sell things themselves and want a price that pays for materials and time.
VIEWS:
- Price: the costs, what to earn, tax and rounding, with the price on a label, what it is made of and what a discount does.
- Saved products: every product beside the others, with its price, its bar and what is left.
STYLE: ${STYLES.price}
FEATURES:
- Materials as lines with an amount and a price, time by the hour, and other costs in per cent
- Costs can be for one piece or for a batch that makes several
- Markup or margin, explained with your own numbers, and changed from one to the other at the same price
- Tax, rounding up to .99, 5 or 10, and the price for several
- A slider that shows what a discount leaves for you, and how many more you must sell
- Products are saved as you type, and can be opened, copied, removed and compared
- 33 currencies
RULES:
- Cost of one = (materials + minutes / 60 x hourly rate) / pieces made, plus the other costs in per cent of that.
- With a markup the price before tax is cost x (1 + per cent). With a margin it is cost / (1 - per cent), at most 95.
- Tax comes on top, then rounding, always up. Left for you = price without tax - cost.
- A discount is taken off the rounded price. For currencies without cents the rounding steps are a hundred times as big.
STATES:
- Price: opens with one example product, marked as one. With no costs it says to add what it costs you.
- Saved products: No products yet. Work out a price and it is saved here, ready to compare with the next.
MINI: products are in localStorage "app:products", the currency in "app:currency". The widget (the latest products with their price) is saved in tellMini(), only from the person's own products. All figures come from work().
DONE WHEN:
1. Start your own product: one material, 1 x 10, no time, a markup of 50. The price is 15 and 5 is left for you.
2. Change to a share of the price: it says 33.3% and the price stays 15. Add 20% tax and round up to .99: the price is 18.99.
3. Set the discount to 40%: it says you lose money on each. Close and open the app: the product is still there.`;

export default {
  id: "price", name: "Price calculator", icon: "tag", html, plan,
  description: "Works out what to ask for something you make or sell, and what is left for you.",
} satisfies ReadyPage;
