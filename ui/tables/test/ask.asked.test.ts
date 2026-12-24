// The phrasings of askAsked.ts, written down before any rule for them. What is sure has to be what was meant; the few that the
// rules do not read are named here, so that one more, or one less, is seen.
import { describe, expect, it } from "vitest";
import { answer, fits, read, say } from "../src/ask";
import type { Question, Sheet } from "../src/types";
import { ASKED } from "./askAsked";
import { MEANT } from "./askMeant";
import { NOW } from "./askOn";
import { attendance, bank, budget, contacts, household, orders, staff, survey, tasks } from "./askSheet";

const TABLES: Record<string, () => Sheet> = { attendance, bank, budget, contacts, household, orders, staff, survey, tasks };
const table = (name: string): Sheet => { const make = TABLES[name]; if (!make) throw new Error(`no table ${name}`); return make(); };
const said = (sheet: Sheet, q: Question | null): string => q ? say(sheet, q).map((p) => p.text).join("") : "";
const all = Object.entries(ASKED).flatMap(([name, list]) => list.map(([words], i) => ({ name, words, meant: MEANT[name]?.[i] ?? { right: [] } })));

describe("phrasings written down beforehand", () => {
  it("has a meaning for each, that its table can be asked", () => {
    for (const [name, list] of Object.entries(ASKED)) expect(MEANT[name], name).toHaveLength(list.length);
    for (const { name, meant } of all) for (const q of meant.right) expect(fits(table(name), q)).toEqual(q);
  });
  it.each(all)("$name: $words", ({ name, words, meant }) => {
    const got = read(table(name), words, NOW);
    // Not being certain is never wrong. Being certain of something else is the worst there is.
    if (got.sure) expect(meant.right).toContainEqual(got.question);
  });
  it("reads all but these with certainty", () => {
    const open = all.filter(({ name, words, meant }) => !meant.unsure && !read(table(name), words, NOW).sure).map((a) => a.words);
    expect(open).toEqual(["customers who ordered for over 500", "products sold less than 3 pieces", "revenue share by product", "percent of answers by department", "share of people that heard from a friend", "3 biggest payments out", "longest serving employee"]);
  });
  it("is never sure once a word it does not know is put anywhere in them", () => {
    for (const { name, words } of all) {
      const sheet = table(name), list = words.split(" ");
      if (read(sheet, words, NOW).sure) for (let i = 0; i <= list.length; i++) expect(read(sheet, [...list.slice(0, i), "zorblax", ...list.slice(i)].join(" "), NOW).sure, `${words} @${i}`).toBe(false);
    }
  }, 30_000); // Many questions, on machines that may be busy with other work.
  it("only ever hands out questions that any table it is asked of can answer", () => {
    for (const { words } of all) for (const make of [budget, orders, attendance, survey, contacts]) { const sheet = make(), { question } = read(sheet, words, NOW); if (question) { expect(fits(sheet, question)).toEqual(question); answer(sheet, question); } }
  }, 30_000); // Many questions, on machines that may be busy with other work.
});

const SURE: [string, [words: string, sentence: string][]][] = [
  ["budget", [
    ["food as a percentage of the total", "Share of the total Amount for each Category, with Food marked"],
    ["what percentage of food spending is lunch", "Share of the total Amount for each What, only where Category is Food, with Lunch marked"],
    ["what percentage of lin's spending is lunch", "Share of the total Amount for each What, only where Person is Lin, with Lunch marked"],
    ["what were our 3 biggest payments this year", "Show the 3 rows with the highest Amount among those in 2026"],
    ["the 3 biggest expenses except hotel", "Show the 3 rows with the highest Amount among those where What is not Hotel"],
    ["average of the 5 biggest expenses", "Average of Amount, from the 5 rows with the highest Amount"],
    ["latest lunch by lin", "Show the row with the latest Date among those where What is Lunch and Person is Lin"],
    ["persons having more than 4 records", "Count the rows for each Person, then keep only results of 5 or more"],
    ["people with more than 2 categories", "Count the different values of Category for each Person, then keep only results of 3 or more"],
    ["people whose average amount is over 50", "Average of Amount for each Person, then keep only results over $50"],
    ["total except from february to april", "Add up Amount, only where Date is not from 1 Feb 2026 to 30 Apr 2026"],
    ["total except march and may", "Add up Amount, only where Date is not in Mar 2026 and Date is not in May 2026"],
    ["total on mondays in march", "Add up Amount, only where Date is on a Monday, and only in Mar 2026"],
    ["total not on mondays", "Add up Amount, only where Date is on a day from Tuesday to Sunday"],
    ["quietest day of the week", "Count the rows for each day of the week, fewest first"],
    ["percentage change in spending march to april", "Add up Amount, comparing Mar 2026 with Apr 2026"],
    ["compare spending on food in january and march", "Add up Amount, comparing Jan 2026 with Mar 2026, only where Category is Food"],
    ["how many more rows in april than march", "Count the rows, comparing Mar 2026 with Apr 2026"],
    ["average number of people per month", "On average for each month of Date, the number of different values of Person"],
    ["weekly average", "On average for each week of Date, the sum of Amount"],
  ]],
  ["orders", [
    ["customers with at least 2 orders in france", "Count the different values of Order ID for each Customer, only where Country is France, then keep only results of 2 or more"],
    ["products with average price over 100", "Average of Unit price for each Product, then keep only results over $100"],
    ["cheapest desk", "Lowest Unit price, only where Product is Desk"],
    ["total not in 2025", "Add up Total, only where Order date is not in 2025"],
  ]],
  ["staff", [
    ["2 oldest people", "Show the 2 rows with the highest Age"], ["newest employee", "Show the row with the latest Start date"],
    ["the 2 highest paid engineers", "Show the 2 rows with the highest Salary among those where Job title is Engineer"],
    ["departments with more than 1 manager", "Count the rows for each Department, only where Job title is Manager, then keep only results of 2 or more"],
  ]],
  ["household", [["what percentage of spending is food", "Share of the total Amount for each Category, only where Type is Expense, with Food marked"], ["average income per month", "On average for each month of Date, the sum of Amount, only where Type is Income"]]],
  ["tasks", [["what percentage of kim's tasks are done", "Share of the rows for each Status, only where Assignee is Kim, with Done marked"]]],
];
/** Each could be taken two ways, or asks for more than one question can hold. */
const NOT_SURE: [string, string[]][] = [
  ["budget", [
    "total for people who spent over 100", "the 5 biggest expenses per category", "biggest 3 expenses of each person", "what percentage of spending is lunch or travel", "percentage of food spending", "what percentage of the total is not lunch",
    "what percentage of spending is over 50", "categories with more than 20% of spending", "people who spent an average of over 50", "people who spent over 100 on average", "how many people spent over 100 in total", "categories over 100",
    "last 5 rows", "latest expenses", "second biggest expense", "biggest 3 expenses vs smallest 3", "total except food in march", "total not before march", "total not from march on", "total on monday", "total last monday", "total each monday",
    "who is the busiest", "which day is busiest", "average spend on mondays", "average spend per day of the week", "average spend per day", "average spend per person", "average spend per person per month", "average amount per month", "average monthly spending by category",
    "march vs april by category", "food march vs april vs may", "this year vs last month", "is april higher than march", "did we spend more in april", "did lin spend more than sam", "who spent more in april than in march", "spending by person latest first",
  ]],
  ["orders", ["share of unit price by product", "average order value per month", "average quantity per order", "customers who bought more than 2 products", "customers with orders over 500", "most recent orders from france", "the two most expensive lines", "3 most expensive products", "cheapest order"]],
  // No rent is in the income: that is one beside the other, not a part of it.
  ["household", ["what percentage of income goes on rent"]],
  ["bank", ["average money in per month", "latest balance"]],
];
describe("other ways to ask", () => {
  for (const [name, list] of SURE) it.each(list)(`${name}: %s`, (words, sentence) => { const got = read(table(name), words, NOW); expect(said(table(name), got.question)).toBe(sentence); expect(got.sure).toBe(true); });
  for (const [name, list] of NOT_SURE) it.each(list)(`${name}, not sure: %s`, (words) => { expect(read(table(name), words, NOW).sure).toBe(false); });

  it("reads its own sentences about all of this back, or says that it is not sure", () => {
    const DAY = 86_400_000, day = (n: number): number => Date.UTC(2026, 0, 1) + n * DAY;
    let x = 11, sure = 0, asked = 0;
    const next = (n: number): number => { x = (x * 48271) % 2147483647; return x % n; };
    for (const make of Object.values(TABLES)) for (let i = 0; i < 350; i++) {
      const sheet = make(), any = (): number => next(sheet.columns.length), c = any(), from = next(100), of = (["rows", "sum", "average", "different"] as const)[next(4)], by = { column: any(), ...(next(2) ? { every: (["month", "week", "weekday"] as const)[next(3)] } : {}) };
      const only = next(3) ? [] : [sheet.columns[c]?.kind !== "date" ? { column: c, is: "any", values: [sheet.text(next(sheet.rows), c)] } : next(2) ? { column: c, is: "weekday", days: [next(7)] } : { column: c, is: "outside", from: day(from), to: day(from + 30) - 1 }];
      const shapes = [{ by, share: true }, { pick: { column: any(), down: next(2) > 0, top: 1 + next(5) } }, { by, groupsWhere: next(2) ? { from: 1 + next(5) } : { to: 1 + next(200) } }, { by, order: "latest" }, { compare: { column: any(), of: [{ from: day(0), to: day(31) - 1 }, { from: day(59), to: day(90) - 1 }] } }, { by, mean: true }];
      const q = fits(sheet, { measure: of === "rows" ? { of } : { of, column: any() }, only, ...shapes[next(6)] });
      if (!q) continue;
      asked++;
      const back = read(sheet, said(sheet, q), NOW);
      if (!back.sure || !back.question) continue;
      sure++;
      const one = answer(sheet, q), two = answer(sheet, back.question), figures = (a: typeof one) => [a.all.value, a.rows, a.groups.map((g) => [g.label, g.value, g.partShown]), a.mean?.value, a.change?.value, a.dropped, a.tied];
      expect(figures(two), said(sheet, q)).toEqual(figures(one));
    }
    expect(sure / asked).toBeGreaterThan(0.75);
  }, 30_000); // Many questions, on machines that may be busy with other work.

  it("does not take a column of shares or percentages for a share", () => {
    const sheet = { ...budget(), columns: budget().columns.map((c, i) => i === 4 ? { ...c, name: "Shares" } : c) };
    expect(read(sheet, "total shares by person", NOW)).not.toMatchObject({ question: { share: true } });
  });
});
