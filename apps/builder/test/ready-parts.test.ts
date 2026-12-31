// @vitest-environment happy-dom
// Money that comes in parts: a deposit on an invoice, and a fee of a club in instalments.
import { expect, it } from "vitest";
import invoice from "../src/core/ready/pages/invoice";
import { use } from "./readyHands";

const two = (n: number) => String(n).padStart(2, "0");
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** Invoices as they are kept from before there were parts. */
const line = (price: number) => [{ what: "Work", qty: 1, price }];
const old = (id: string, price: number, more: object = {}) => ({ id, no: `N-${id}`, date: day(-20), due: day(-3), to: `Customer ${id}`, about: "", lines: line(price), off: 0, tax: 0, note: "", cur: "USD", paid: "", ...more });

it("Invoice: a deposit and the rest, on the sheet, in the list and in the reminder", () => use(invoice, async (by) => {
  await by.press("A part was paid");
  await by.type("#part-sum", "900");
  await by.send("#part-form");
  expect(by.text("#part-error")).toBe("That is more than is still to come, $750.00.");
  await by.type("#part-sum", "200");
  await by.type("#part-date", day(-2));
  await by.send("#part-form");
  expect(by.text("#sheet")).toMatch(/In all\$750\.00Paid on [^$]*\u2212\$200\.00Still to pay\$550\.00/);
  expect(by.text("#headline")).toContain("$200.00 came in. 3 days late.");
  await by.press("All invoices");
  // 550 of this one and 100 of the other.
  expect(by.text("#figures")).toContain("Still to be paid$650.00");
  let copied = "";
  Object.defineProperty(by.win.navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied = t; } } });
  await by.press("Copy a reminder for Customer 1");
  expect(copied).toContain("$550.00 of it is still to come");
  // The rest makes it paid, and one press takes that back again.
  await by.press("Mark N-1 as paid");
  expect(by.text("#figures")).toContain("Still to be paid$100.00");
  await by.press("Undo");
  expect(by.text("#figures")).toContain("Still to be paid$650.00");
  await by.press("Invoice");
  await by.press("A part was paid");
  await by.type("#part-sum", "550");
  await by.send("#part-form");
  expect(by.text(".stamp")).toBe("Paid");
  await by.press("Not paid after all");
  expect(by.text("#sheet")).toContain("Still to pay$550.00");
}, { "app:invoices": [old("1", 750), old("2", 100)], "app:current": "1" }));

it("Invoice: a wrong part is taken back, and one that is used again starts with nothing paid", () => use(invoice, async (by) => {
  await by.press("A part was paid");
  await by.type("#part-sum", "33.40");
  await by.send("#part-form");
  expect(by.text("#sheet")).toContain("Still to pay$66.60");
  await by.press("Use again");
  expect(by.text("#sheet")).toContain("To pay$100.00");
  await by.press("All invoices");
  await by.press("Customer 2N-2 \u00b7 $33.40 came in. 3 days late");
  await by.press("A part was paid");
  await by.press("Take back");
  expect(by.text("#part-left")).toBe("$100.00 of $100.00 is still to come.");
  expect(by.text("#sheet")).toContain("To pay$100.00");
}, { "app:invoices": [old("2", 100)], "app:current": "2" }));

it("Invoice: what came in counts for the year it came in", () => use(invoice, async (by) => {
  await by.press("All invoices");
  const year = new Date().getFullYear();
  expect(by.text("#figures")).toContain(`Paid in ${year}$370.00`);
}, { "app:invoices": [old("3", 500, { got: [{ id: "a", date: `${new Date().getFullYear() - 1}-12-20`, amount: 200 }, { id: "b", date: day(0), amount: 300 }], paid: day(0) }), old("4", 70, { paid: day(0) })], "app:current": "3" }));
