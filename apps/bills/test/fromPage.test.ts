// What a page sends to Bills: only fields that are what they should be, no long number, and nothing worked out that the page does not say.
import { describe, expect, it } from "vitest";
import { daysSaid, alreadyHere, isTheirs, pageAmount, readPageBill, trialFrom } from "../src/fromPage";
import type { BillOut } from "../src/outlook";
import { webPage } from "../src/pricePage";

const TODAY = "2026-12-25", price = (amount: number, x: object = {}) => ({ plan: "Solo", amount, currency: "INR", every: 1, unit: "month", ...x });
const read = (data: object, x: object = {}) => readPageBill({ intent: "create.bill", data: { title: "Music", url: "https://music.example/plans", ...data }, from: "dev.mini.browser", ...x }, TODAY);

describe("reading what was sent", () => {
  it("takes the name, the prices, the day and the page", () => {
    expect(read({ prices: [price(11900)], next: "2027-01-05", open: true })).toEqual({
      name: "Music", site: "music.example", url: "https://music.example/plans", prices: [price(11900)], next: "2027-01-05", watch: "https://music.example/plans",
    });
  });
  it("is nothing for another opening, or when there is nothing in it", () => {
    for (const p of [null, undefined, "x", {}, { bill: "b1" }, { intent: "share.text", data: { title: "Music" } }, { intent: "create.bill" }, { intent: "create.bill", data: [] }]) expect(readPageBill(p, TODAY)).toBeNull();
    expect(read({ title: " ", prices: [{ plan: "x" }] })).toBeNull();
  });
  it("drops prices that are not prices, those for the first months and those that are there twice", () => {
    expect(read({ prices: [price(0), price(-5), price(11900, { currency: "Rs" }), price(11900, { unit: "moon" }), price(9900, { intro: true }), price(17900), price(17900), "x", null] })?.prices).toEqual([price(17900)]);
    expect(read({ prices: Array.from({ length: 50 }, (_, i) => price(100 + i)) })?.prices).toHaveLength(24);
  });
  it("keeps no card, account or customer number: not in the name, not in the address", () => {
    expect(read({ title: "Power 4111111111111111 bill No.20264411", prices: [price(100)] })?.name).toBe("Power bill");
    expect(webPage("https://power.example/account/12345678901/bills?id=5")).toBe("https://power.example/account/");
    expect(webPage("https://power.example/bill?acct=1234-5678-9012&month=5")).toBe("https://power.example/bill?month=5");
    expect(webPage("https://shop.example/order?token=abc&lang=en&utm_source=x#top")).toBe("https://shop.example/order?lang=en");
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "https://ann:pw@shop.example/", "", undefined, 5]) expect(webPage(bad)).toBeNull();
  });
  it("reads a date that can be two days as both, and leaves out one that is over", () => {
    expect(daysSaid("5/1/2027", "2026-12-20")).toEqual(["2027-01-05", "2027-05-01"]);
    expect(daysSaid("05-01-27", "2026-12-20")).toEqual(["2027-01-05", "2027-05-01"]);
    expect(daysSaid("5/1/2027", "2027-02-01")).toEqual(["2027-05-01"]);
    expect(daysSaid("25/12/2026", "2026-12-20")).toEqual(["2026-12-25"]);
    for (const none of ["1/2/2020", "5 January", "1/2/2099", "1/2/3/2027", "", undefined]) expect(daysSaid(none, "2026-12-20")).toEqual([]);
  });
  it("takes a day only when it is one and is still to come, and a free trial by its days or its end", () => {
    expect([read({ next: "2026-12-01" })?.next, read({ next: "5/1/2027" })?.next, read({ next: "2027-02-31" })?.next, read({ next: "2099-01-01" })?.next]).toEqual([undefined, undefined, undefined, undefined]);
    expect(read({ said: "5/1/2027" })?.said).toBe("5/1/2027");
    expect(read({ said: "5/1/2027", next: "2027-01-05" })?.said).toBeUndefined();
    expect(read({ trial: { days: 30 } })?.trial).toEqual({ days: 30 });
    expect(read({ trial: { months: 1 } })?.trial).toEqual({ months: 1 });
    expect([trialFrom({ days: 30 }, "2026-12-25"), trialFrom({ months: 1 }, "2027-01-31"), trialFrom({ until: "2027-01-24" }, TODAY), trialFrom(undefined, TODAY)]).toEqual([{ text: "30 days", until: "2027-01-24" }, { text: "1 month", until: "2027-02-28" }, null, null]);
    expect(read({ trial: { until: "2027-01-24" } })).toMatchObject({ trial: { until: "2027-01-24" }, next: "2027-01-24" });
    for (const trial of [{ days: 0 }, { days: 4000 }, { days: "30" }, { months: 13 }, { until: "2026-01-01" }, 5]) expect(read({ trial })?.trial).toBeUndefined();
  });
  it("offers to follow only an open page of prices", () => {
    expect(read({ prices: [price(100)] })?.watch).toBeUndefined();
    expect(read({ due: { amount: 100, currency: "INR" }, open: true })?.watch).toBeUndefined();
    expect(read({ prices: [price(100)], open: true, url: "http://music.example/plans" })?.watch).toBeUndefined();
  });
  it("takes what is due once, and no such sum beside prices", () => {
    expect(read({ due: { amount: 124050, currency: "INR" }, next: "2027-01-10" })).toMatchObject({ due: { amount: 124050, currency: "INR" }, prices: [], next: "2027-01-10" });
    expect(read({ due: { amount: 124050, currency: "INR" }, prices: [price(100)] })?.due).toBeUndefined();
  });
});

describe("the person's currency", () => {
  it("takes a bare $ for their own dollar and never another currency for theirs", () => {
    expect([isTheirs({ amount: 1, currency: "USD", guessed: true }, "CAD"), isTheirs({ amount: 1, currency: "USD" }, "CAD"), isTheirs({ amount: 1, currency: "USD", guessed: true }, "INR"), isTheirs({ amount: 1, currency: "INR" }, "INR")]).toEqual([true, false, false, true]);
    expect([pageAmount({ amount: 11900, currency: "INR" }), pageAmount({ amount: 1200, currency: "JPY" })]).toEqual([119, 1200]);
  });
});

describe("a bill that is there already", () => {
  const bill = (id: string, name: string, x: object = {}) => ({ id, name, cancelled: false, ...x }) as BillOut;
  it("is found by its name or by the site its price is followed on, one in use first", () => {
    const list = [bill("1", "Music", { cancelled: true }), bill("2", "Tunes", { pricePage: { site: "music.example" } }), bill("3", "Rent")];
    expect(alreadyHere(list, " rent ", "x.example")?.id).toBe("3");
    expect(alreadyHere(list, "Music", "music.example")?.id).toBe("2");
    expect(alreadyHere(list, "Music", "")?.id).toBe("1");
    expect(alreadyHere(list, "", "")).toBeUndefined();
  });
});
