// @vitest-environment happy-dom
// Money that comes in parts: a deposit on an invoice, and a fee of a club in instalments.
import { expect, it } from "vitest";
import invoice from "../src/core/ready/pages/invoice";
import split from "../src/core/ready/pages/split";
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

const trip = (costs: object[]) => ({ "app:groups": [{ id: "g", name: "Lake", cur: "USD", people: ["Ana", "Ben", "Caro"].map((name, i) => ({ id: `p${i}`, name, tone: i })), costs }], "app:group": "g" });
const dinner = { id: "c", what: "Dinner", amount: 10000, by: "p0", for: ["p0", "p1", "p2"], date: day(-1) };

it("Shared costs: some have a part of their own, and the others share the rest", () => use(split, async (by) => {
  by.type("#what", "Tickets");
  by.type("#amount", "100");
  expect(by.text("#each")).toBe("$33.33 each");
  await by.press("Not the same for each");
  by.type('[data-part="p1"]', "50.50");
  expect(by.text("#each")).toBe("$24.75 for each of the others");
  by.type('[data-part="p2"]', "60");
  await by.send("#form");
  expect(by.text("#error")).toBe("The parts come to $110.50, and it was $100.");
  by.type('[data-part="p2"]', "9.50");
  by.type('[data-part="p0"]', "30");
  await by.send("#form");
  expect(by.text("#error")).toBe("The parts come to $90, and it was $100. Leave one empty, and it takes the rest.");
  by.type('[data-part="p0"]', "");
  await by.send("#form");
  expect(by.text("#costs")).toContain("Ana paid, for Ana $40, Ben $50.50, Caro $9.50");
  expect(by.text("#scale")).toMatch(/Anagets \$60.*owes \$9\.50.*Benowes \$50\.50/);
  // The next one is the same for each again, and changing this one shows its parts.
  expect(by.every("[data-part]")).toHaveLength(0);
  await by.press("Change Tickets");
  expect(by.every("[data-part]").map((f) => f.value)).toEqual(["", "50.5", "9.5"]);
  await by.press("The same for each");
  await by.send("#form");
  expect(by.text("#costs")).toContain("Ana paid, for everyone");
}, trip([])));

it("Shared costs: a part of what somebody owes can be given back", () => use(split, async (by) => {
  await by.press("Get even");
  await by.press("Ben has paid Ana another amount");
  await by.send("#some-form");
  expect(by.text("#some-error")).toBe("Type how much it was, like 24 or 24.50.");
  by.type("#some-sum", "20");
  by.type("#some-date", day(-1));
  await by.send("#some-form");
  expect(by.text("#gives")).toContain("Ben$13.33A");
  await by.press("Undo");
  expect(by.text("#gives")).toContain("Ben$33.33A");
}, trip([dinner])));

// A line taken out after the deposit left an invoice "late" with nothing to pay, and the deposit could not be taken back.
it("Invoice: one whose sum goes down to what came in is not late any more, and its parts can still be taken back", () => use(invoice, async (by) => {
  await by.press("All invoices");
  expect(by.text("#figures")).toContain("Still to be paid$100.00");
  expect(by.text("#list")).not.toContain("late");
  await by.press("Invoice");
  await by.press("A part was paid");
  await by.press("Take back $200.00 from " + new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }));
  expect(by.text("#part-left")).toBe("$150.00 of $150.00 is still to come.");
}, { "app:invoices": [old("5", 150, { got: [{ id: "a", date: day(0), amount: 200 }] }), old("6", 100, { due: day(3) })], "app:current": "5" }));

// Work added to an invoice that was paid in parts: taking "paid" off to ask for it threw away the last payment.
it("Invoice: more work on one that is paid leaves what came in as it was", () => use(invoice, async (by) => {
  await by.type('[aria-label="Price each, line 1"]', "600");
  await by.press("Not paid after all");
  expect(by.text("#sheet")).toContain("Still to pay$100.00");
  await by.press("Mark as paid");
  await by.press("Not paid after all");
  expect(by.text("#sheet")).toContain("Still to pay$100.00");
}, { "app:invoices": [old("7", 500, { got: [{ id: "a", date: day(-2), amount: 200 }, { id: "b", date: day(0), amount: 300 }], paid: day(0) })], "app:current": "7" }));

// Parts of 3.50 and 3.50 of 7.40 became 4 and 4 of 7 yen, and the third one was owed a yen for a dinner.
it("Shared costs: uneven parts still come to the cost in a currency without cents", () => use(split, async (by) => {
  await by.press("People");
  by.type("#currency", "JPY");
  await by.press("Costs");
  expect(by.text("#costs")).toContain("for A \u00a53, B \u00a54, C \u00a50");
  expect(by.text("#costs")).toContain("for A \u00a54, B \u00a53, C \u00a53");
  for (const what of ["Dinner", "Tea"]) {
    await by.press(`Change ${what}`);
    await by.send("#form");
    expect(by.text("#error")).toBe("");
  }
}, { "app:groups": [{ id: "g", name: "Trip", cur: "USD", people: ["a", "b", "c"].map((id, tone) => ({ id, name: id.toUpperCase(), tone })), costs: [
  { id: "1", what: "Dinner", amount: 740, by: "a", for: ["a", "b", "c"], date: day(0), own: { a: 350, b: 350 } },
  { id: "2", what: "Tea", amount: 1000, by: "a", for: ["a", "b", "c"], date: day(0), own: { a: 340, b: 330, c: 330 } }] }] }));
