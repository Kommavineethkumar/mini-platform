// Plain words to questions, over tables like the ones people have. What is sure has to be right; what is not has to say so.
import { describe, expect, it } from "vitest";
import { answer, fits, read, say } from "../src/ask";
import type { Question, Sheet } from "../src/types";
import { d, NOW, on } from "./askOn";
import { attendance, bank, budget, contacts, date, household, money, number, orders, sheetOf, staff, survey, tasks, yesno } from "./askSheet";

const DAY = 86_400_000;
type Case = [words: string, question: Question];

const b = on(budget()), o = on(orders()), a = on(attendance()), s = on(survey()), k = on(bank()), p = on(contacts()), h = on(household()), f = on(staff()), t = on(tasks());
const SURE: [string, Sheet, Case[]][] = [
  ["a budget", budget(), [
    ["how much did Lin spend on lunch", b.sum("Amount")({ only: [b.any("Person", "Lin"), b.any("What", "Lunch")] })],
    ["total amount by category", b.sum("Amount")({ by: "Category" })],
    ["What's the total amount for Lin?", b.sum("Amount")({ only: [b.any("Person", "Lin")] })],
    ["Sam's lunch total", b.sum("Amount")({ only: [b.any("Person", "Sam"), b.any("What", "Lunch")] })],
    ["total by month", b.sum("Amount")({ by: "Date", every: "month" })],
    ["weekly totals for lin", b.sum("Amount")({ by: "Date", every: "week", only: [b.any("Person", "Lin")] })],
    ["how much did we spend last month", b.sum("Amount")({ only: [b.days("Date", "2026-03-01", "2026-03-31")] })],
    ["how much did we spend in march", b.sum("Amount")({ only: [b.days("Date", "2026-03-01", "2026-03-31")] })],
    ["total since March", b.sum("Amount")({ only: [b.from("Date", d("2026-03-01"))] })],
    ["total amount after 14 March 2026", b.sum("Amount")({ only: [b.from("Date", d("2026-03-15"))] })],
    ["total amount before march", b.sum("Amount")({ only: [b.to("Date", d("2026-03-01") - 1)] })],
    ["total until the end of march", b.sum("Amount")({ only: [b.to("Date", d("2026-04-01") - 1)] })],
    ["total from February to April", b.sum("Amount")({ only: [b.days("Date", "2026-02-01", "2026-04-30")] })],
    ["total from 1 to 15 march", b.sum("Amount")({ only: [b.days("Date", "2026-03-01", "2026-03-15")] })],
    ["total between 1 March 2026 and 15 April 2026", b.sum("Amount")({ only: [b.days("Date", "2026-03-01", "2026-04-15")] })],
    ["how much was spent on 3/14/2026", b.sum("Amount")({ only: [b.days("Date", "2026-03-14")] })],
    ["how much was spent on 2026-03-14", b.sum("Amount")({ only: [b.days("Date", "2026-03-14")] })],
    ["how much was spent in Q1", b.sum("Amount")({ only: [b.days("Date", "2026-01-01", "2026-03-31")] })],
    ["how much was spent yesterday", b.sum("Amount")({ only: [b.days("Date", "2026-04-19")] })],
    ["how much did we spend last week", b.sum("Amount")({ only: [b.days("Date", "2026-04-13", "2026-04-19")] })],
    ["How much has Lin spent so far this year?", b.sum("Amount")({ only: [b.any("Person", "Lin"), b.days("Date", "2026-01-01", "2026-04-20")] })],
    ["how much in the last 30 days", b.sum("Amount")({ only: [b.days("Date", "2026-03-22", "2026-04-20")] })],
    ["average amount per category", b.average("Amount")({ by: "Category" })],
    ["median amount", b.middle("Amount")()],
    ["biggest expense", b.highest("Amount")()],
    ["the cheapest lunch", b.lowest("Amount")({ only: [b.any("What", "Lunch")] })],
    ["largest amount by category", b.highest("Amount")({ by: "Category" })],
    ["when was the latest expense", b.highest("Date")()],
    ["who spent the most", b.sum("Amount")({ by: "Person", order: "most", first: true })],
    ["who spent the least on food", b.sum("Amount")({ by: "Person", only: [b.any("Category", "Food")], order: "least", first: true })],
    ["which category did we spend the most on", b.sum("Amount")({ by: "Category", order: "most", first: true })],
    ["which month had the least spending", b.sum("Amount")({ by: "Date", every: "month", order: "least", first: true })],
    ["which 3 people spent the most", b.sum("Amount")({ by: "Person", order: "most", top: 3 })],
    ["top 3 people by amount in march", b.sum("Amount")({ by: "Person", only: [b.days("Date", "2026-03-01", "2026-03-31")], order: "most", top: 3 })],
    ["bottom 2 categories by amount", b.sum("Amount")({ by: "Category", order: "least", top: 2 })],
    ["most common category", b.rows({ by: "Category", order: "most" })],
    ["who had the most lunches", b.rows({ by: "Person", only: [b.any("What", "Lunch")], order: "most", first: true })],
    ["how many rows are unpaid", b.rows({ only: [b.any("Paid", "No")] })],
    ["total not paid by person", b.sum("Amount")({ by: "Person", only: [b.any("Paid", "No")] })],
    ["how many over 50", b.rows({ only: [b.from("Amount", 50.01)] })],
    ["how many under $50", b.rows({ only: [b.to("Amount", 49.99)] })],
    ["how many of at least 48", b.rows({ only: [b.from("Amount", 48)] })],
    ["total where amount is not over 50", b.sum("Amount")({ only: [b.to("Amount", 50)] })],
    ["how many rows where amount is between 10 and 50", b.rows({ only: [b.span("Amount", 10, 50)] })],
    ["total amount over 10 and under 50", b.sum("Amount")({ only: [b.span("Amount", 10.01, 49.99)] })],
    ["how much for food or travel", b.sum("Amount")({ only: [b.any("Category", "Food", "Travel")] })],
    ["how much for food, not Lin", b.sum("Amount")({ only: [b.any("Category", "Food"), b.none("Person", "Lin")] })],
    ["total for everyone except Sam", b.sum("Amount")({ only: [b.none("Person", "Sam")] })],
    ["total amount without lunch or taxi", b.sum("Amount")({ only: [b.none("What", "Lunch", "Taxi")] })],
    ["how many without a category", b.rows({ only: [b.empty("Category")] })],
    ["total where category is not empty", b.sum("Amount")({ only: [b.filled("Category")] })],
    ["compare total for lin and sam", b.sum("Amount")({ by: "Person", only: [b.any("Person", "Lin", "Sam")] })],
    ["total march vs april", b.sum("Amount")(b.beside("Date", ["2026-03-01", "2026-03-31"], ["2026-04-01", "2026-04-30"]))],
    ["people with more than 2 rows", b.rows({ by: "Person", groupsWhere: { from: 3 } })],
    ["average number of rows per month", b.rows({ by: "Date", every: "month", mean: true })],
    ["average spend per month", b.sum("Amount")({ by: "Date", every: "month", mean: true })],
    ["total not in march", b.sum("Amount")({ only: [b.notDays("Date", "2026-03-01", "2026-03-31")] })],
    ["the 5 biggest expenses", b.rows(b.most("Amount", 5))],
    ["how many different people", b.different("Person")()],
    ["number of rows per category, highest first", b.rows({ by: "Category", order: "most" })],
    ["total amount by catgory", b.sum("Amount")({ by: "Category" })],
    ["averge amount by persn", b.average("Amount")({ by: "Person" })],
    ["spending by person", b.sum("Amount")({ by: "Person" })],
  ]],
  ["orders", orders(), [
    // Two lines share INV-001, so the orders are not the rows.
    ["how many orders", o.different("Order ID")()],
    ["how many orders by country", o.different("Order ID")({ by: "Country" })],
    ["which customer has the most orders", o.different("Order ID")({ by: "Customer", order: "most", first: true })],
    ["orders by month", o.different("Order ID")({ by: "Order date", every: "month" })],
    ["total by ship month", o.sum("Total")({ by: "Ship date", every: "month" })],
    ["how many customers in france", o.different("Customer")({ only: [o.any("Country", "France")] })],
    ["total for acme", o.sum("Total")({ only: [o.any("Customer", "Acme Ltd")] })],
    ["total for birch & co", o.sum("Total")({ only: [o.any("Customer", "Birch & Co")] })],
    ["how many are on hold", o.rows({ only: [o.any("Status", "On hold")] })],
    ["total excluding returned", o.sum("Total")({ only: [o.none("Status", "Returned")] })],
    ["total by country excluding france", o.sum("Total")({ by: "Country", only: [o.none("Country", "France")] })],
    ["total for desk lamps in france or spain", o.sum("Total")({ only: [o.any("Product", "Desk lamp"), o.any("Country", "France", "Spain")] })],
    ["average unit price by product", o.average("Unit price")({ by: "Product" })],
    ["which product has the highest price", o.highest("Unit price")({ by: "Product", order: "most", first: true })],
    ["units by country", o.sum("Quantity")({ by: "Country" })],
    ["total for quantity over 5", o.sum("Total")({ only: [o.from("Quantity", 6)] })],
    ["top 3 products by quantity in france", o.sum("Quantity")({ by: "Product", only: [o.any("Country", "France")], order: "most", top: 3 })],
    ["how many orders have no ship date", o.different("Order ID")({ only: [o.empty("Ship date")] })],
    ["total for order inv-004", o.sum("Total")({ only: [o.any("Order ID", "INV-004")] })],
    ["total where order date is in february", o.sum("Total")({ only: [o.days("Order date", "2026-02-01", "2026-02-28")] })],
    ["total since november", o.sum("Total")({ only: [o.from("Order date", d("2025-11-01"))] })],
    ["total in 2025", o.sum("Total")({ only: [o.days("Order date", "2025-01-01", "2025-12-31")] })],
    ["compare france and germany by total", o.sum("Total")({ by: "Country", only: [o.any("Country", "France", "Germany")], order: "most" })],
  ]],
  ["attendance", attendance(), [
    ["who worked the most hours", a.sum("Hours")({ by: "Name", order: "most", first: true })],
    ["how many hours did jo work", a.sum("Hours")({ only: [a.any("Name", "Jo Park")] })],
    ["hours by team in march", a.sum("Hours")({ by: "Team", only: [a.any("Month", "March")] })],
    ["hours in january or march", a.sum("Hours")({ only: [a.any("Month", "January", "March")] })],
    ["hours per person excluding feb", a.sum("Hours")({ by: "Name", only: [a.none("Month", "February")] })],
    ["how many were present in march", a.rows({ only: [a.any("Present", "Yes"), a.any("Month", "March")] })],
    ["how many not present by reason", a.rows({ by: "Reason", only: [a.any("Present", "No")] })],
    ["how many people were sick", a.different("Name")({ only: [a.any("Reason", "Sick")] })],
    ["which team has the lowest average hours", a.average("Hours")({ by: "Team", order: "least", first: true })],
    ["how many worked more than 7 hours", a.rows({ only: [a.from("Hours", 7.1)] })],
  ]],
  ["a survey", survey(), [
    ["average satisfaction by department", s.average("Satisfaction")({ by: "Department" })],
    ["how many would recommend", s.rows({ only: [s.any("Would recommend", "Yes")] })],
    ["how many would not recommend", s.rows({ only: [s.any("Would recommend", "No")] })],
    ["how many responses", s.rows()],
    ["average response rate", s.average("Response rate")()],
    ["how many with satisfaction 4 or 5", s.rows({ only: [s.span("Satisfaction", 4, 5)] })],
    ["how many with response rate over 60%", s.rows({ only: [s.from("Response rate", 61)] })],
    ["count by satisfaction", s.rows({ by: "Satisfaction" })],
    ['how many comments mention "coffee"', s.rows({ only: [s.has("Comments", "coffee")] })],
  ]],
  ["a bank statement", bank(), [
    ["how much did i spend on rent", k.sum("Money out")({ only: [k.any("Description", "Rent")] })],
    ["spending by month", k.sum("Money out")({ by: "Date", every: "month" })],
    ["highest balance", k.highest("Balance")()],
  ]],
  ["money in and money out", household(), [
    ["how much did we spend", h.sum("Amount")({ only: [h.any("Type", "Expense")] })],
    ["total income", h.sum("Amount")({ only: [h.any("Type", "Income")] })],
    ["total expenses by category", h.sum("Amount")({ by: "Category", only: [h.any("Type", "Expense")] })],
    ["biggest expense in february", h.highest("Amount")({ only: [h.any("Type", "Expense"), h.days("Date", "2026-02-01", "2026-02-28")] })],
  ]],
  ["staff", staff(), [
    ["how many people in sales", f.rows({ only: [f.any("Department", "Sales")] })],
    ["how many employees by department", f.rows({ by: "Department" })],
    ["total salary for IT", f.sum("Salary")({ only: [f.any("Department", "IT")] })],
    ["average age of remote staff", f.average("Age")({ only: [f.any("Remote", "Yes")] })],
    ["who is the oldest", f.rows(f.most("Age"))],
    ["how many started since 2020", f.rows({ only: [f.from("Start date", d("2020-01-01"))] })],
  ]],
  ["tasks", tasks(), [
    ["how many tasks are not done", t.rows({ only: [t.none("Status", "Done")] })],
    ["how many high or medium priority tasks", t.rows({ only: [t.any("Priority", "High", "Medium")] })],
    ["who has the most tasks", t.rows({ by: "Assignee", order: "most", first: true })],
    ["how many due this week", t.rows({ only: [t.days("Due date", "2026-04-20", "2026-04-26")] })],
    ["how many tasks completed in april", t.rows({ only: [t.days("Completed", "2026-04-01", "2026-04-30")] })],
  ]],
  ["contacts", contacts(), [
    ["how many people live in york", p.rows({ only: [p.any("City", "York")] })],
    ["how many contacts per city", p.rows({ by: "City" })],
    ["how many have no email", p.rows({ only: [p.empty("Email")] })],
    ["how many have a phone", p.rows({ only: [p.filled("Phone")] })],
  ]],
];

// Each of these can be answered wrongly while sounding certain.
const NOT_SURE: [string, Sheet, string[]][] = [
  ["a budget", budget(), [
    "hello", "lin", "what percentage is travel", "how much of the total is food", "difference between march and april", "how much more did Lin spend than Sam",
    "how much did Bob spend", "total income", "total amount before tax", "how much did we spend by category and person", "how much did Lin spend on lunch and Sam on train",
    "which people spent more than 100", "how many people spent over 50", 
    "how much lin or lunch", "total amount in march and may", "average amount of the top 5", "highest and lowest amount",
    "how much was spent on monday", "how much was spent on 01/03/2026", "how much in the last 3 months", "total amount for people starting with L", "how much was paid by Lin",
    "total food minus travel", "twice the total", "what did lin buy most", "how much would we save without travel", "is lin over budget", "running total by month",
    "which category had the highest amount", "how much did Lin spend in 31 february",
  ]],
  ["orders", orders(), [
    "best customer", "which product sold the most", "average orders per customer", "how much does a desk cost", "total price", "sales by country", "total orders", "how many orders of 5 or more",
    "how many desks were sold", "which customer bought the most chairs", "repeat customers", "late orders", "how many orders shipped in december", "total quantity by county", "growth by month", "total for order 4",
  ]],
  ["attendance", attendance(), ["how many times was mia absent", "total hours since february", "who is not present", "how many hours a month", "hours jan to mar", "how many hours over 7"]],
  ["a survey", survey(), ["how many comments contain tea", "total response rate", "total satisfaction", "satisfaction by department", "average respondent id", "which department has the best satisfaction"]],
  ["a bank statement", bank(), ["how much came in", "how much did i earn", "what is my balance", "total balance", "how much money do i have", "how much money in march", "total money out and in", "balance at the end of january", "total rent"]],
  ["money in and money out", household(), ["how much did we earn", "total income minus expenses", "savings", "net income"]],
  ["staff", staff(), ["total salary for it", "how many earn over 60000", "how many left in 2025", "how many people over 40"]],
  ["tasks", tasks(), ["how many are overdue", "who has the most open tasks"]],
  ["contacts", contacts(), ["email for ada", "how many orr", "how many called ada or in leeds"]],
];

describe("plain words", () => {
  for (const [name, sheet, cases] of SURE) describe(name, () => {
    it.each(cases)("%s", (words, question) => {
      expect(read(sheet, words, NOW)).toEqual({ question, sure: true, missed: [] });
      expect(fits(sheet, question)).toEqual(question);
    });
  });
  for (const [name, sheet, cases] of NOT_SURE) describe(`${name}: not sure`, () => {
    it.each(cases)("%s", (words) => { expect(read(sheet, words, NOW).sure).toBe(false); });
  });

  it.each([
    ["best selling product", "sum", "most"], ["best-selling product", "sum", "most"], ["what is our worst product", "sum", "least"], ["which product sells best", "sum", "most"],
    ["which product sold the least", "sum", "least"], ["least popular product", "rows", "least"], ["3 best customers", "sum", "most"], ["who was the best customer", "sum", "most"], ["worst month", "sum", "least"],
  ])("guesses what is meant by %s, and says that it is a guess", (words, of, order) => {
    const { question, sure, missed } = read(orders(), words, NOW);
    expect({ sure, missed, of: question?.measure.of, order: question?.order }).toEqual({ sure: false, missed: [], of, order });
    expect(question?.top).toBe(/^3/.test(words) ? 3 : undefined);
  });
  it("keeps the rows that were asked for, and never the others, where something is not to be", () => {
    const amount = budget().columns.findIndex((c) => c.name === "Amount"), out = (from: number, to: number) => ({ column: amount, is: "outside", from, to }), kept = (words: string) => read(budget(), words, NOW).question?.only;
    for (const w of ["rows where amount is not between 10 and 50", "amount not between 10 and 50", "amount outside 10 to 50", "how many rows where amount isn't between 50 and 10"]) expect(kept(w), w).toEqual([out(10, 50)]);
    expect(kept("rows where amount is not 12.5")).toEqual([out(12.5, 12.5)]);
    expect(kept("rows where amount is between 50 and 10")).toEqual([b.span("Amount", 10, 50)]);
    expect([kept("amount less than or equal to 10"), kept("rows where amount is greater than or equal to 10"), kept("amount more or equal to 10")]).toEqual([[b.to("Amount", 10)], [b.from("Amount", 10)], [b.from("Amount", 10)]]);
    expect(kept("rows where category is neither food nor travel")).toEqual([b.none("Category", "Food", "Travel")]);
    // Below zero, in the words people have for it.
    for (const w of ["rows where amount is negative", "negative amounts", "rows where amount is below zero", "amount less than zero"]) expect(kept(w), w).toEqual([b.to("Amount", -0.01)]);
    expect([kept("rows where amount is not negative"), kept("rows where amount is positive"), kept("rows where amount is not positive")]).toEqual([[b.from("Amount", 0)], [b.from("Amount", 0.01)], [b.to("Amount", 0)]]);
    for (const w of ["rows where what does not contain lunch", "rows not containing lunch", "what doesn't contain lunch"]) expect(kept(w), w).toEqual([b.none("What", "Lunch")]);
    expect(kept('rows where what does not contain "gro"')).toEqual([b.none("What", "Groceries")]);
    expect(kept("rows where what does not contain zebra") ?? []).toEqual([]);
    // Empty or a word is one condition. As two no row holds both.
    expect([kept("rows where category is empty or food"), kept("rows where category is food or empty")]).toEqual([[b.any("Category", "Food", "")], [b.any("Category", "Food", "")]]);
    expect(kept("rows where category is not food or empty")).toEqual([b.none("Category", "Food", "")]);
  });
  it("does not guess where best names nothing to look for", () => {
    expect(read(orders(), "best", NOW)).toEqual({ question: null, sure: false, missed: ["best"] });
  });

  it("names the words it did not understand, as they were typed", () => {
    expect(read(budget(), "How much did Bob spend on Lunch?", NOW).missed).toEqual(["Bob"]);
    expect(read(budget(), "total amount for food minus VAT", NOW).missed).toEqual(["minus", "VAT"]);
    expect(read(budget(), "Good morning", NOW)).toEqual({ question: null, sure: false, missed: ["Good", "morning"] });
  });

  it("is never sure once a word it does not know is put anywhere in a question", () => {
    for (const [, sheet, cases] of SURE) for (const [words] of cases) {
      const list = words.split(" ");
      for (let i = 0; i <= list.length; i++) {
        const got = read(sheet, [...list.slice(0, i), "zorblax", ...list.slice(i)].join(" "), NOW);
        expect(got.sure, `${words} @${i}`).toBe(false);
      }
    }
  }, 30_000); // Many questions, on machines that may be busy with other work.

  it("only ever hands out questions the sheet can be asked", () => {
    for (const [, , cases] of [...SURE, ...NOT_SURE]) for (const c of cases) for (const sheet of [budget(), orders(), attendance(), survey(), bank(), contacts()]) {
      const { question } = read(sheet, typeof c === "string" ? c : c[0], NOW);
      if (question) { expect(fits(sheet, question)).toEqual(question); answer(sheet, question); }
    }
  }, 30_000); // Many questions, on machines that may be busy with other work.

  it("is in doubt about a month that comes twice, and takes the latest one gone by", () => {
    const sheet = sheetOf([date("Date"), money("Amount")], [["2024-06-03", "$1.00"], ["2025-06-03", "$2.00"], ["2026-06-03", "$4.00"]]);
    expect(read(sheet, "total amount in june", NOW)).toEqual({ question: { measure: { of: "sum", column: 1 }, only: [{ column: 0, is: "between", from: d("2025-06-01"), to: d("2025-07-01") - 1 }] }, sure: false, missed: [] });
    expect(read(sheet, "total amount in june 2026", NOW).sure).toBe(true);
  });

  it("is in doubt when two columns share a name, or a value is in two columns", () => {
    const twins = sheetOf([money("Amount"), money("Amount"), "City"], [["$1.00", "$2.00", "York"], ["$1.00", "$2.00", "Hull"]]);
    expect(read(twins, "total amount by city", NOW)).toMatchObject({ sure: false, question: { measure: { of: "sum", column: 0 }, by: { column: 2 } } });
    const both = sheetOf(["Buyer", "Seller", money("Amount")], [["Lin", "Sam", "$1.00"], ["Sam", "Lin", "$2.00"]]);
    expect(read(both, "total for lin", NOW).sure).toBe(false);
    expect(read(both, "total where seller is lin", NOW)).toEqual({ question: { measure: { of: "sum", column: 2 }, only: [{ column: 1, is: "any", values: ["Lin"] }] }, sure: true, missed: [] });
  });

  it("does not take the US for us", () => {
    const sheet = sheetOf(["Country", number("Sales")], [["US", "1"], ["US", "2"], ["Peru", "3"]]);
    expect(read(sheet, "total sales for US", NOW)).toEqual({ question: { measure: { of: "sum", column: 1 }, only: [{ column: 0, is: "any", values: ["US"] }] }, sure: true, missed: [] });
    expect(read(sheet, "total sales for us", NOW).sure).toBe(false);
  });

  it("does not add up spending where money also comes in", () => {
    const sheet = sheetOf([date("Date"), "Payee", money("Amount")], [["2026-01-01", "Shop", "-$5.00"], ["2026-01-02", "Work", "$900.00"], ["2026-01-03", "Shop", "-$7.00"]]);
    expect(read(sheet, "how much did I spend", NOW).sure).toBe(false);
    expect(read(sheet, "total amount for shop", NOW).sure).toBe(true);
  });

  it("reads headings run together, and a year that is a column", () => {
    const sheet = sheetOf([{ name: "fiscalYear", kind: "number", adds: false }, "customer_name", number("itemsSold")], [["2024", "Ann", "3"], ["2025", "Bo", "4"]]);
    expect(read(sheet, "total items sold by customer name", NOW)).toEqual({ question: { measure: { of: "sum", column: 2 }, by: { column: 1 }, only: [] }, sure: true, missed: [] });
    const years = sheetOf([{ name: "Year", kind: "number", adds: false }, number("Sales")], [["2024", "3"], ["2025", "4"]]);
    expect(read(years, "total sales in 2025", NOW)).toEqual({ question: { measure: { of: "sum", column: 1 }, only: [{ column: 0, is: "between", from: 2025, to: 2025 }] }, sure: true, missed: [] });
    expect(read(years, "sales by year", NOW)).toMatchObject({ question: { by: { column: 0 } } });
  });

  it("has nothing to say of an empty table, and does not break on one", () => {
    expect(read(sheetOf([], []), "total amount", NOW)).toEqual({ question: null, sure: false, missed: ["total", "amount"] });
    for (const words of ["total amount by city in march", "the ".repeat(200), "of the total for all the amount of ".repeat(20), "not in by for the city ".repeat(30), "lin, lin or lin and ".repeat(30), "who spent the most", "", "???", "top 5 cities by amount", "x".repeat(5_000), "a ".repeat(3_000)]) {
      const got = read(sheetOf(["City", money("Amount"), date("Date"), yesno("Paid")], []), words, NOW);
      if (got.question) answer(sheetOf(["City", money("Amount"), date("Date"), yesno("Paid")], []), got.question);
    }
  });

  it("reads its own sentences back, or says that it is not sure", () => {
    const seed = (() => { let x = 7; return (n: number) => { x = (x * 48271) % 2147483647; return x % n; }; })();
    let sure = 0, all = 0;
    for (const [, sheet] of SURE) for (let i = 0; i < 400; i++) {
      const pick = (): number => seed(sheet.columns.length), of = (["rows", "sum", "average", "middle", "lowest", "highest", "different"] as const)[seed(7)];
      const c = pick(), row = seed(sheet.rows), kind = sheet.columns[c].kind, key = sheet.key(row, c);
      const only: unknown[] = seed(3) ? [kind === "text" || kind === "yesno" ? { column: c, is: seed(3) ? "any" : "none", values: [sheet.text(row, c)] } : { column: c, is: "between", ...(seed(2) ? { from: key } : {}), ...(seed(2) ? { to: kind === "date" && key !== null ? key + DAY - 1 : key } : {}) }] : [];
      const by = pick();
      const q = fits(sheet, { measure: of === "rows" ? { of } : { of, column: pick() }, ...(seed(3) ? { by: { column: by, ...(sheet.columns[by].kind === "date" ? { every: (["day", "week", "month", "quarter", "year"] as const)[seed(5)] } : {}) }, ...(seed(2) ? { order: (["most", "least"] as const)[seed(2)] } : {}), ...(seed(2) ? { top: 1 + seed(4) } : {}) } : {}), only });
      if (!q) continue;
      all++;
      const words = say(sheet, q).map((x) => x.text).join(""), back = read(sheet, words, NOW);
      if (!back.sure || !back.question) continue;
      sure++;
      const one = answer(sheet, q), two = answer(sheet, back.question);
      const figures = (x: typeof one) => [x.all.value, x.rows.length, x.groups.map((g) => [g.label, g.value]).sort()];
      // The count of rows and of what is different in every row are one figure, however it is said.
      expect(figures(two), words).toEqual(figures(one));
    }
    expect(sure / all).toBeGreaterThan(0.85);
  }, 30_000); // Many questions, on machines that may be busy with other work.
});

describe("a table whose dates stand under Day, and whose pieces stand under Number", () => {
  const sheet = sheetOf([date("Day"), "Item", "Sold at", number("Number"), money("Income")], [
    ["2026-03-02", "Bread", "Market", "3", "$12.00"], ["2026-03-03", "Cake", "Shop", "2", "$20.00"], ["2026-03-03", "Bread", "Shop", "5", "$20.00"], ["2026-03-04", "Bread", "Market", "1", "$4.00"],
  ]);
  const ask = (words: string) => read(sheet, words, NOW);
  it("goes by the day when a day is asked for, and still by the month when a month is", () => {
    for (const words of ["income per day", "income by day", "which day had the most income"]) expect(ask(words).question?.by, words).toEqual({ column: 0, every: "day" });
    expect(ask("income by month").question?.by).toEqual({ column: 0, every: "month" });
  });
  it("adds up the column called Number, and counts where something is counted", () => {
    expect(ask("number by item").question?.measure).toEqual({ of: "sum", column: 3 });
    expect(ask("number of rows by item").question?.measure).toEqual({ of: "rows" });
  });
  it("names the second column that one answer cannot go by as well", () => {
    const { question, sure, second } = ask("income by item and sold at");
    expect([question?.by, sure, second]).toEqual([{ column: 1 }, false, 2]);
    expect(ask("income by item").second).toBeUndefined();
  });
  it("knows when one of the groups is asked for, and not all of them in an order", () => {
    expect([ask("which item had the most income").question?.first, ask("best item").question?.first]).toEqual([true, true]);
    for (const words of ["income by item, highest first", "top 2 items by income", "income by item"]) expect(ask(words).question?.first, words).toBeUndefined();
  });
});
