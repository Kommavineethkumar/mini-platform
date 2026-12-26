// A table to try before there is a file at hand: what a small bakery sold over the last weeks. It opens like any table that is no
// file yet, says that it is an example, and goes again with one press. Pure.
import type { Making } from "@mini/tables/file";

/** It has one key, so that asking for it again shows the one that is there. */
export const EXAMPLE_KEY = "example1";
export const EXAMPLE_NAME = "Example: bakery sales";
/** Asked as the table opens: the answer beside it says more than a line about asking. */
export const EXAMPLE_QUESTION = "Income by item";
const DAY_MS = 86_400_000, DAYS = 60, PER_WEEK = 5;
const SOLD: readonly [item: string, kind: string, price: number][] = [["Sourdough loaf", "Bread", 6], ["Rye loaf", "Bread", 5], ["Croissant", "Pastry", 3], ["Cinnamon bun", "Pastry", 4], ["Lemon cake", "Cake", 28], ["Carrot cake", "Cake", 30]];
const WHERE = ["Shop", "Market", "Online"] as const;

/** The same rows each time, with days that end today, so that a question about last month has something to find. */
export function exampleTable(today: Date): Making & { name: string; key: string; example: true } {
  const end = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()), rows: string[][] = [];
  for (let back = DAYS, i = 0; back >= 0; back--) {
    const at = new Date(end - back * DAY_MS), day = at.toISOString().slice(0, 10);
    if (at.getUTCDay() === 0 || at.getUTCDay() > PER_WEEK) continue;
    const [item, kind, price] = SOLD[(i * 5 + (back % 3)) % SOLD.length] ?? SOLD[0] as (typeof SOLD)[number], number = kind === "Cake" ? 1 + (i % 3) : 6 + ((i * 7) % 15);
    rows.push([day, item, kind, WHERE[(i * 2 + (i % 5 === 0 ? 1 : 0)) % 3] ?? "Shop", String(number), String(number * price)]);
    i++;
  }
  return { name: EXAMPLE_NAME, key: EXAMPLE_KEY, example: true, columns: ["Day", "Item", "Kind", "Sold at", "Pieces", "Income"], rows };
}
