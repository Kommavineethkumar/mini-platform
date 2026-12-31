// @vitest-environment happy-dom
// Money for an order that comes in parts: a deposit when it is taken, the rest when it is delivered.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { newsOf } from "../src/core/ready/renew";
import { type By, day, desk } from "./readyDesk";

/** An order of 100 as it is kept from before there were payments. */
function order(by: By, customer: string, more: object = {}) {
  const id = by.kept.orders?.add({ customer, status: "New", deliverOn: day(3), paid: "Not paid", ...more })?.id ?? "";
  by.kept.lines?.add({ order: id, item: "Cake", amount: 2, price: 50 });
  return id;
}
const orders = (as: (by: By) => Promise<void>) => desk("orders", as);

it("a deposit is kept with the order, and what is left stays to pay", () => orders(async (by) => {
  const id = order(by, "Ana Costa");
  order(by, "Tom Reed");
  order(by, "Mei Tan", { paid: "Paid" });
  await by.press("All orders");
  expect(by.text("#headline")).toContain("$200 not paid yet");
  await by.open("Ana Costa");
  await by.press("Add payment");
  expect((by.win.document.querySelector('dialog [name="amount"]') as unknown as HTMLInputElement).value).toBe("100");
  await by.fill({ amount: "120" });
  expect(by.text("dialog")).toContain("That is more than is still to come, $100.");
  await by.fill({ amount: "30.50", how: "By card" });
  expect(by.text("#record-figures")).toContain("Still to pay$69.50$30.50 came in");
  expect(by.text("#headline")).toContain("$169.50 not paid yet");
  await by.press("All orders");
  expect(by.rows().find((x) => x.includes("Ana Costa"))).toContain("$30.50 came in, $69.50 still to pay");
  expect(by.rows().find((x) => x.includes("Tom Reed"))).toContain("not paid");
  // On the day, whoever brings it knows what to ask for.
  expect((by.saved("reminders") as { text: string }[]).map((x) => x.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Deliver today: Ana Costa .*\$69\.50 still to pay$/), "Deliver today: Tom Reed"]));
  await by.pick("Payment", "A part was paid");
  expect(by.text("#all-list")).toContain("Ana Costa");
  expect(by.text("#all-list")).not.toContain("Tom Reed");
  await by.open("Ana Costa");
  // The rest makes it paid, and no choice beside it says something else.
  await by.press("Add payment");
  await by.fill({});
  expect(by.text("#record-figures")).toContain("Paid$100");
  expect(by.win.document.querySelector('#record-quick [aria-label="Paid"]')).toBeNull();
  expect(by.text("#headline")).toContain("$100 not paid yet");
  expect(by.kept.payments?.all().filter((p) => p.order === id)).toHaveLength(2);
}));

it("an order that says Paid is paid whatever came in, and one with no prices says what came in", () => orders(async (by) => {
  order(by, "Ana Costa");
  await by.press("All orders");
  await by.open("Ana Costa");
  await by.press("Add payment");
  await by.fill({ amount: "90" });
  await by.pick("Paid", "Paid");
  expect(by.text("#headline")).not.toContain("not paid yet");
  expect(by.text("#record-figures")).toContain("Paid$90");
  await by.pick("Paid", "Not paid");
  expect(by.text("#headline")).toContain("$10 not paid yet");
  await by.press("All orders");
  const id = by.kept.orders?.add({ customer: "Tom Reed", status: "New", paid: "Not paid" })?.id;
  by.kept.payments?.add({ order: id, amount: 40, paidOn: day(0) });
  await by.press("Board");
  await by.press("All orders");
  expect(by.rows().find((x) => x.includes("Tom Reed"))).toMatch(/\$40 came in(?!,)/);
}));

it("a standing order starts again with nothing paid", () => orders(async (by) => {
  const id = order(by, "Harbour Hotel", { repeats: "Every week" });
  by.kept.payments?.add({ order: id, amount: 100, paidOn: day(0) });
  by.kept.orders?.update(id, { status: "Delivered" });
  const next = by.kept.orders?.all().find((r) => r.customer === "Harbour Hotel" && r.id !== id && !r.demo);
  expect(next).toMatchObject({ paid: "Not paid", deliverOn: day(10) });
  expect(by.kept.payments?.all().filter((p) => p.order === next?.id)).toEqual([]);
}));

// 1.5 at 333 yen stood as ¥500, and 500 was refused as "more than is still to come, ¥500".
it.each([["JPY", 1.5, 333, "500"], ["USD", 0.3, 3.35, "1.01"]])("the total as it is shown can be paid: %s", (currency, amount, price, paid) => orders(async (by) => {
  const id = by.kept.orders?.add({ customer: "Ana Costa", status: "New", paid: "Not paid", currency })?.id;
  by.kept.lines?.add({ order: id, item: "Cheese", amount, price });
  await by.press("All orders");
  await by.open("Ana Costa");
  expect(by.text("#record-figures")).toMatch(new RegExp(`Total.${paid}`));
  await by.press("Add payment");
  await by.fill({ amount: paid });
  expect(by.text("#record-figures")).toMatch(new RegExp(`Paid.${paid}`));
}));

it("whoever has the app is told what is new in it", async () => {
  const { html } = await makeReady("orders");
  expect(newsOf(html.replace(/"payments": \{[\s\S]*?\n {2}\}/, '"x": {"one":"x","many":"xs","fields":{"a":"text"}}'), html).comes).toContain("A list of payments");
});

it("what the form says of a payment stays to be read when Save is pressed with a mouse", () => orders(async (by) => {
  order(by, "Ana Costa");
  await by.press("All orders");
  await by.open("Ana Costa");
  await by.press("Add payment");
  const doc = by.win.document, sum = doc.querySelector('dialog [name="amount"]') as unknown as HTMLInputElement;
  const fire = (el: unknown, type: string) => (el as { dispatchEvent(e: unknown): void }).dispatchEvent(new by.win.Event(type, { bubbles: true, cancelable: true }));
  sum.value = "120";
  fire(sum, "input");
  // As a browser does it: the press takes the keyboard from the field, and what it was typed in is looked at a moment after.
  fire(doc.querySelector("#editor-save"), "pointerdown");
  fire(sum, "focusout");
  fire(doc.querySelector("#editor-save"), "pointerup");
  fire(doc.querySelector("dialog form"), "submit");
  await new Promise((r) => setTimeout(r, 120));
  const said = doc.querySelector("#editor .form-error.whole") as unknown as HTMLElement;
  expect([said.hidden, said.textContent]).toEqual([false, "That is more than is still to come, $100."]);
  sum.value = "90";
  fire(sum, "input");
  fire(sum, "focusout");
  expect(said.hidden).toBe(true);
}));
