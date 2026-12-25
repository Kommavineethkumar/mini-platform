import { describe, expect, it } from "vitest";
import { fromText, sentText } from "../src/fromText";

const TODAY = "2026-12-20";
const read = (text: string, home = "INR", title = "") => fromText({ text, title }, home, TODAY);
/** The amount and the currency alone. */
const sum = (text: string, home = "INR"): string => { const { amount, currency } = read(text, home); return amount === undefined ? "" : `${amount}${currency ? ` ${currency}` : ""}`; };

describe("a line about a cost", () => {
  it.each([
    ["Dinner at Luigi's 1,250", { what: "Dinner at Luigi's", amount: "1,250" }],
    ["I paid €40 for the museum yesterday", { what: "Museum", amount: "40", currency: "EUR", date: "2026-12-19" }],
    ["We've paid 40 euros for the museum.", { what: "Museum", amount: "40", currency: "EUR" }],
    ["Lunch was 12.50", { what: "Lunch", amount: "12.50" }],
    ["Taxi on 3 December: ₹300", { what: "Taxi", amount: "300", currency: "INR", date: "2026-12-03" }],
    ["- [ ] Groceries – Rs. 1,250/-", { what: "Groceries", amount: "1,250", currency: "INR" }],
    ["Ana paid 40 for pizza", { what: "Ana paid for pizza", amount: "40" }],
    ["Hi all! I paid $40 for the taxi today. Can you pay me back?", { what: "Taxi", amount: "40", currency: "USD", date: TODAY }],
    ["Dinner\n1,250", { what: "Dinner", amount: "1,250" }],
    ["Can you add the taxi? It was ₹450.", { what: "Can you add the taxi", amount: "450", currency: "INR" }],
    ["You paid ₹850.00 to Swiggy on 18 Dec 2026, 8:14 PM. UPI Ref No 435812345678", { what: "Swiggy", amount: "850.00", currency: "INR", date: "2026-12-18" }],
    ["Hotel for 3 nights, 14 to 17 May 2027, €420 total", { what: "Hotel for 3 nights", amount: "420", currency: "EUR" }],
    ["**Dinner** at _Luigi's_: **€84.50**", { what: "Dinner at Luigi's", amount: "84.50", currency: "EUR" }],
    ["Netflix 649/month", { what: "Netflix", amount: "649" }], ["Netflix ₹649 per month", { what: "Netflix", amount: "649", currency: "INR" }],
    ["1. Dinner 40", { what: "Dinner", amount: "40" }],
    ["Tickets 4 x €12 = €48", { what: "Tickets 4 x €12", amount: "48", currency: "EUR" }],
    ["Pizza with Ana", { what: "Pizza with Ana" }],
    ["वड़ा पाव ₹120", { what: "वड़ा पाव", amount: "120", currency: "INR" }],
  ])("%s", (text, is) => { expect(read(text)).toEqual(is); });
  it("takes the title when the text has no words for it", () => {
    expect(read("₹1,250", "INR", "Dinner at\nLuigi's")).toEqual({ what: "Dinner at Luigi's", amount: "1,250", currency: "INR" });
    expect(read("https://example.com/r/4821", "INR", "")).toEqual({ what: "" });
  });
});

it("leaves the amount empty where a k after it says thousands, near or a space away", () => {
  for (const t of ["Rent 50k", "Rent 50 k", "50 k rent", "Deposit ₹2.5 k"]) expect(read(t), t).not.toHaveProperty("amount");
  expect(read("Dinner 40 kebab house")).toMatchObject({ amount: "40" });
});
it("names a cost without the word that belongs to its amount", () => { expect(read("Deposit ₹2 lakh for the flat")).toEqual({ what: "Deposit for the flat", amount: "200000", currency: "INR" }); });

describe("a receipt", () => {
  it("is named by its first line, and its total counts", () => {
    expect(read("Luigi's Trattoria\nTel. 030 1234567\n24.11.2026 19:45\nTable 4\n2 x Pizza 18,00\nWasser 3,50\nZwischensumme 1.230,00\nTotal: 1.234,50\nVISA **** 4821", "EUR"))
      .toEqual({ what: "Luigi's Trattoria", amount: "1.234,50", date: "2026-11-24" });
  });
  it.each([
    ["Subtotal 40.00\nTax 4.00\nTotal 44.00\nCash 50.00\nChange 6.00", "44.00"],
    ["Total\n44.00", "44.00"],
    ["Total excl. VAT 40.00\nTotal 44.00", "44.00"],
    ["Total 40.00\nTip 4.00\nGrand total 44.00", "44.00"],
    ["Total (3 items): €44.00", "44.00 EUR"],
    ["Pizza 12, wine 20, €32 in total", "32 EUR"],
    ["Total savings 5.00\nTotal 44.00", "44.00"],
    ["Summe EUR 1 234,50", "1 234,50 EUR"],
    // How many things there are is no amount, and neither is the cash before the change.
    ["Total items 5\nAmount 44.00", "44.00"], ["Total qty: 3\nAmount: 44.00", "44.00"], ["Items total: 3\n€44.00", "44.00 EUR"], ["Items total 44.00", "44.00"], ["Total items 5", ""],
    ["Total 44.00\nAmount paid 50.00\nChange 6.00", "44.00"], ["Amount paid 50.00\nChange 6.00", ""], ["Total 44.00\nTip 6.00\nAmount paid 50.00", "50.00"],
    // Two totals that differ, or none among several sums: the person knows better.
    ["Total 40.00\nTotal 44.00", ""],
    ["Pizza 12.00\nWine 20.00", ""],
  ])("%j", (text, is) => { expect(sum(text)).toBe(is); });
});

describe("the amount", () => {
  it.each([
    // The one with a sign, else the one written like money, else the only number.
    ["2 beers and 1 pizza ₹850", "850 INR"], ["Dinner for 4, 1,250", "1,250"], ["2 beers 14.50", "14.50"], ["Rent 20000", "20000"], ["Paid 40 for 4 people", "40"],
    ["Split €40 and €12", ""], ["Dinner 40 for 4", ""], ["Beer 3 120", ""],
    ["40€", "40 EUR"], ["40 €", "40 EUR"], ["EUR 40", "40 EUR"], ["40eur", "40 EUR"], ["Coffee 3 €12.50", "12.50 EUR"], ["Coffee 3 € 12.50", ""],
    ["¥1200", "1200 JPY"], ["$40 CAD", "40 CAD"], ["US$40", "40 USD"], ["KWD 1.250", "1.250 KWD"], ["1'234.50 CHF", "1'234.50 CHF"], ["1,23,456.50", "1,23,456.50"], ["1 250,00 zł", "1 250,00 PLN"],
    ["Deposit ₹2 lakh", "200000 INR"], ["₹1.5 lakhs", "150000 INR"], ["2 lakh rupees", "200000 INR"], ["$1.2 million", "1200000 USD"], ["Rent 40 thousand", "40000"], ["Flat 1.25 crore", "12500000"], ["₹500 Cr", ""], ["Deposit ₹1.250 lakh", ""], ["House $1.125 million", ""], ["€900 billion", ""],
    // A price for one is not what was paid.
    ["₹1,250, ₹312.50 each", "1,250 INR"], ["€40 per person", ""], ["€40/night", ""], ["2 x 12.50", ""], ["Refund -€40", ""], ["20% off, 80", "80"],
  ])("%s", (text, is) => { expect(sum(text)).toBe(is); });
  it("is not a date, a time, a phone number, an address or another number of something", () => {
    for (const text of ["Lunch 24/11/2026", "Lunch at 12:30", "Lunch at 7 pm", "Call +91 98765 43210", "Call 98765 43210", "Call (020) 7946 0958", "Call 555-1234", "Order 4821", "Invoice no. 250", "INV-2031", "Room #12", "Christmas 2026", "Pages 40-50", "Card ending 1234", "192.168.1.1", "0958", "123456789012", "https://example.com/40", "ana40@example.com 1/2", "5 km", "500ml", "4½"]) expect(sum(text), text).toBe("");
    expect(sum("Taxi 300, driver +91 98765 43210, 24 Nov, 7.30 pm")).toBe("300");
  });
  it("reads a sign that several currencies share as the group's own, and says nothing when it is nobody's in particular", () => {
    expect([sum("$40", "AUD"), sum("$40", "EUR"), sum("Rs 40", "PKR"), sum("Rs 40", "EUR"), sum("40 kr", "SEK")]).toEqual(["40 AUD", "40 USD", "40 PKR", "40 INR", "40 SEK"]);
    expect([sum("40 kr", "EUR"), sum("C$40", "EUR"), sum("MX$40", "EUR"), sum("₿40", "EUR")]).toEqual(["", "", "", ""]);
    expect([sum("R 500", "ZAR"), sum("Room R 500", "EUR"), sum("COFFEE CUP 3.50", "EUR"), sum("Taxi TRY 500", "EUR")]).toEqual(["500 ZAR", "500", "3.50", "500 TRY"]);
  });
});

describe("the day", () => {
  it.each([
    ["Taxi 2026-11-24", "2026-11-24"], ["Taxi 24.11.26", "2026-11-24"], ["Taxi 24/11/2026", "2026-11-24"], ["Taxi 11/24/2026", "2026-11-24"], ["Taxi Nov 24, 2026", "2026-11-24"], ["Taxi on the 24th of November", "2026-11-24"], ["Taxi 5/5/2026", "2026-05-05"],
    // Not plain, ahead, too long ago without a year, or no day at all.
    ["Taxi 03/04/2026", undefined], ["Hotel 4 January 2027", undefined], ["Hotel 28 December", undefined], ["Taxi 31 November", undefined], ["1 December and 2 December", undefined], ["May 12.50", undefined],
  ])("%s", (text, is) => { expect(read(text).date).toBe(is); });
  it("goes back over the new year when the text gives none", () => { expect(fromText({ text: "Taxi 28 December", title: "" }, "INR", "2027-01-03").date).toBe("2026-12-28"); });
});

describe("any text at all", () => {
  it("is cut to size, and gives nothing that is not plain text", () => {
    expect(read("")).toEqual({ what: "" });
    expect(read(" \n\t\u0000 \u202e")).toEqual({ what: "" });
    expect(read("Din\u202ener\u0007 at\tLuigi's\u0000 40")).toEqual({ what: "Dinner at Luigi's", amount: "40" });
    expect(read("<b>Dinner</b> 40").what).toBe("<b>Dinner</b>");
    const long = read(`${"very ".repeat(100)}good dinner 40`);
    expect(long.what.length).toBeLessThanOrEqual(120);
    expect(long.what.endsWith("very")).toBe(true);
    expect(read("🍕".repeat(400)).what).toBe("");
    expect(read(`a${"🍕".repeat(400)}`).what).toMatch(/^A(🍕)+$/u);
  });
  it("is read fast, however it is made", () => {
    const start = performance.now();
    for (const part of ["-", " ", "1 ", "1,", "1.", "€", "total ", "at ", "12 May ", "1 234 ", "a. B", "00 ", "x ", "\n", "@.", "@", "a@", "5 to ", "was ", "('"]) read(part.repeat(20_000));
    expect(performance.now() - start).toBeLessThan(2000);
  });
  it("comes from an intent that shares words, and no other", () => {
    expect(sentText({ intent: "share.text", data: { text: "  Dinner 40", title: 5 } })).toEqual({ text: "Dinner 40", title: "" });
    expect(sentText({ intent: "share.text", data: { text: "x".repeat(50_000), title: "y".repeat(5000) } })).toEqual({ text: "x".repeat(10_000), title: "y".repeat(500) });
    for (const data of [null, undefined, {}, { text: 5 }, { text: " \n" }]) expect(sentText({ intent: "share.text", data })).toBeNull();
    expect(sentText({ intent: "share.url", data: { text: "Dinner 40" } })).toBeNull();
  });
});
