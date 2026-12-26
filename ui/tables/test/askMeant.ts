// What the reader should make of askAsked.ts, written down before the rules were: the question each person meant, and whether it
// can be read with certainty at all. The list and the words stay as they were asked.
import type { Question } from "../src/types";
import { d, on } from "./askOn";
import { attendance, bank, budget, contacts, household, orders, staff, survey, tasks } from "./askSheet";

/** Any of these is right. With `unsure`, being certain of anything else is wrong, and not being certain is fine. */
export interface Meant { right: Question[]; unsure?: boolean }
const is = (...right: Question[]): Meant => ({ right }), unsure = (...right: Question[]): Meant => ({ right, unsure: true });

const b = on(budget()), o = on(orders()), a = on(attendance()), s = on(survey()), k = on(bank()), f = on(staff()), t = on(tasks()), p = on(contacts()), h = on(household());
const sum = b.sum("Amount"), jan: [string, string] = ["2026-01-01", "2026-01-31"], feb: [string, string] = ["2026-02-01", "2026-02-28"], mar: [string, string] = ["2026-03-01", "2026-03-31"], apr: [string, string] = ["2026-04-01", "2026-04-30"];
const lin = b.any("Person", "Lin"), food = b.any("Category", "Food"), perMonth = sum({ by: "Date", every: "month", mean: true }), perWeek = { by: "Date", every: "week", mean: true } as const;
const latest = sum({ by: "Date", every: "month", order: "latest" }), aprilOnMarch = sum(b.beside("Date", mar, apr)), out = h.any("Type", "Expense");

/** In the order of askAsked.ts. */
export const MEANT: Record<string, Meant[]> = {
  budget: [
    is(sum({ by: "What", share: true, mark: ["Lunch"] })),
    is(sum({ by: "Category", share: true, mark: ["Travel"] })),
    is(sum({ by: "Category", share: true })),
    unsure(sum({ by: "Category", share: true })),
    is(sum({ by: "Person", share: true, mark: ["Lin"] })),
    is(sum({ by: "Person", share: true })),
    is(sum({ by: "Category", share: true, mark: ["Food"], only: [b.days("Date", ...mar)] })),
    is(sum({ by: "Person", share: true, mark: ["Sam"] })),
    is(sum({ by: "Category", share: true })),
    is(b.rows({ by: "Paid", share: true, mark: ["No"] })),
    is(sum({ by: "Category", share: true, order: "most" })),
    is(sum({ by: "Person", share: true, mark: ["Lin"], only: [food] })),
    is(b.rows(b.most("Amount", 5))),
    is(b.rows(b.most("Amount", 3))),
    is(b.rows(b.most("Amount", 5))),
    is(b.rows(b.most("Date", 10))),
    is(b.rows({ ...b.most("Amount"), only: [lin] }), b.highest("Amount")({ only: [lin] })),
    is(b.rows({ ...b.least("Amount", 3), only: [b.any("What", "Lunch")] })),
    is(b.rows(b.most("Date")), b.highest("Date")()),
    is(b.rows(b.least("Amount", 4))),
    is(b.rows({ ...b.most("Amount", 10), only: [b.any("Category", "Travel")] })),
    is(b.rows({ ...b.most("Amount", 2), only: [b.days("Date", ...mar)] })),
    is(b.rows(b.most("Date", 3))),
    is(sum(b.most("Amount", 3))),
    is(sum({ by: "Person", groupsWhere: { from: 100.01 } })),
    unsure(sum({ by: "Person", groupsWhere: { from: 200.01 } })),
    is(b.rows({ by: "Category", groupsWhere: { to: 2 } })),
    is(sum({ by: "Category", groupsWhere: { from: 100.01 } })),
    is(b.rows({ by: "Person", groupsWhere: { from: 4 } })),
    is(sum({ by: "Date", every: "month", groupsWhere: { from: 150.01 } })),
    is(sum({ by: "Date", every: "month", groupsWhere: { to: 99.99 } })),
    is(latest), is(latest), is(latest),
    is(sum({ only: [b.notDays("Date", ...mar)] })),
    is(sum({ only: [b.notDays("Date", ...apr)] })),
    is(sum({ only: [b.notDays("Date", ...mar)] })),
    is(sum({ only: [b.weekday("Date", 5, 6)] })),
    is(sum({ only: [lin, b.weekday("Date", 6)] })),
    is(b.rows({ by: "Date", every: "weekday", order: "most", first: true })),
    is(sum({ by: "Date", every: "weekday", order: "most", first: true })),
    is(sum({ by: "Date", every: "weekday" })),
    is(sum({ only: [b.weekday("Date", 0, 1, 2, 3, 4)] })),
    is(sum({ by: "Date", every: "weekday", only: [b.weekday("Date", 0, 4)] })),
    is(aprilOnMarch), is(aprilOnMarch), is(aprilOnMarch), is(aprilOnMarch),
    is(sum(b.beside("Date", ["2026-01-01", "2026-03-31"], ["2026-04-01", "2026-06-30"]))),
    is(sum(b.beside("Date", feb, mar))),
    is(aprilOnMarch),
    is(sum({ ...b.beside("Date", mar, apr), only: [food] })),
    is(sum(b.beside("Date", feb, mar))),
    is(perMonth),
    is(sum(perWeek)),
    is(perMonth), is(perMonth),
    is(sum({ ...perWeek, only: [lin] })),
    is(b.rows({ by: "Date", every: "month", mean: true })),
    is(sum({ by: "Date", every: "month", mean: true, only: [food] })),
    unsure(perMonth),
  ],
  orders: [
    // Two lines share one order number, so the rows are not the orders.
    unsure(o.rows(o.most("Total", 5)), o.sum("Total")({ by: "Order ID", order: "most", top: 5 })),
    is(o.rows(o.least("Unit price"))),
    unsure(o.rows(o.most("Order date", 3))),
    is(o.different("Order ID")({ by: "Customer", groupsWhere: { from: 2 } })),
    is(o.sum("Total")({ by: "Customer", groupsWhere: { from: 500.01 } })),
    unsure(o.rows({ by: "Status", share: true, mark: ["Returned"] })),
    is(o.sum("Total")({ by: "Country", share: true })),
    is(o.rows({ ...o.most("Total", 2), only: [o.any("Country", "France")] }), o.sum("Total")({ by: "Order ID", only: [o.any("Country", "France")], order: "most", top: 2 })),
    is(o.different("Order ID")({ by: "Order date", every: "weekday" })),
    is(o.sum("Total")(o.beside("Order date", ["2025-12-01", "2025-12-31"], jan))),
    is(o.different("Order ID")({ by: "Order date", every: "month", mean: true })),
    is(o.sum("Quantity")({ by: "Product", groupsWhere: { to: 2 } })),
    is(o.sum("Total")({ by: "Product", share: true })),
    is(o.sum("Total")(o.beside("Order date", ["2025-01-01", "2025-12-31"], ["2026-01-01", "2026-12-31"]))),
    is(o.different("Customer")({ by: "Country", groupsWhere: { from: 2 } })),
    unsure(o.rows(o.most("Total")), o.sum("Total")({ by: "Order ID", order: "most" })),
    is(o.rows(o.most("Quantity", 3))),
    is(o.sum("Total")({ by: "Order date", every: "month", order: "latest" })),
  ],
  attendance: [
    is(a.rows({ by: "Present", share: true, mark: ["Yes"], only: [a.any("Name", "Mia Chen")] })),
    is(a.sum("Hours")({ by: "Name", groupsWhere: { from: 20.1 } })),
    is(a.sum("Hours")({ by: "Team", share: true })),
    is(a.sum("Hours")({ by: "Month", groupsWhere: { to: 9.9 } })),
    unsure(),
  ],
  survey: [
    is(s.rows({ by: "Would recommend", share: true, mark: ["Yes"] })),
    is(s.rows({ by: "Department", share: true })),
    is(s.average("Satisfaction")({ by: "Department", groupsWhere: { from: 4.000001 } })),
    is(s.rows(s.least("Satisfaction", 2))),
    is(s.rows({ by: "How did you hear about us?", share: true, mark: ["Friend"] })),
  ],
  bank: [
    is(k.rows(k.most("Money out", 3))),
    unsure(k.sum("Money out")({ by: "Date", every: "month", mean: true })),
    is(k.sum("Money out")(k.beside("Date", mar, apr))),
    is(k.sum("Money out")({ by: "Description", share: true, mark: ["Rent"] })),
    is(k.rows(k.most("Date", 5))),
    is(k.sum("Money out")(k.beside("Date", jan, feb))),
  ],
  staff: [
    is(f.rows(f.most("Salary", 5))),
    is(f.rows(f.least("Age", 2))),
    is(f.rows({ by: "Department", groupsWhere: { from: 3 } })),
    is(f.rows({ by: "Remote", share: true, mark: ["Yes"] })),
    is(f.rows(f.least("Start date"))),
    is(f.sum("Salary")({ by: "Department", share: true })),
    is(f.rows(f.most("Salary", 3))),
  ],
  tasks: [
    unsure(t.rows({ ...t.least("Due date", 2), only: [t.from("Due date", d("2026-04-20"))] })),
    is(t.rows({ by: "Status", share: true, mark: ["Done"] })),
    unsure(t.rows({ by: "Assignee", only: [t.none("Status", "Done")], groupsWhere: { from: 2 } })),
    is(t.rows(t.most("Estimate", 2))),
  ],
  contacts: [
    is(p.rows({ by: "City", groupsWhere: { from: 2 } })),
    unsure(),
    is(p.rows({ by: "City", share: true, mark: ["Leeds"] })),
  ],
  household: [
    is(h.sum("Amount")({ by: "Category", share: true, mark: ["Rent"], only: [out] })),
    is(h.sum("Amount")({ by: "Date", every: "month", mean: true, only: [out] })),
    is(h.sum("Amount")({ ...h.beside("Date", jan, feb), only: [out] })),
    is(h.sum("Amount")({ ...h.beside("Date", jan, feb), only: [h.any("Type", "Income")] })),
  ],
};
