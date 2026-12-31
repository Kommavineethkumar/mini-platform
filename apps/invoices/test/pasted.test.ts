// Lines of work read from pasted words: what is taken for a price, and above all what is not.
import { describe, expect, it } from "vitest";
import { isSeveral, readPasted, sentLines } from "../src/pasted";

const said = (text: string, code = "EUR"): string[] => readPasted(text, code).map((l) => `${l.what} | ${l.quantity} | ${l.price}`);

describe("lines pasted into an invoice", () => {
  it.each([
    ["Logo design: 400", "Logo design | 1 | 400"],
    ["- Logo design – €1,250.50", "Logo design | 1 | 1,250.50"],
    ["Hosting €120", "Hosting | 1 | 120"],
    ["Hosting 120.00", "Hosting | 1 | 120.00"],
    ["Hosting 120 EUR", "Hosting | 1 | 120"],
    ["Hosting, 1,200", "Hosting | 1 | 1,200"],
    ["Three flyers 3 x 80", "Three flyers | 3 | 80"],
    ["Development, 12 h at 80", "Development (h) | 12 | 80"],
    ["1. Workshop: 2 days @ €450 = €900", "Workshop (days) | 2 | 450"],
    ["Flyers 3 @ €80", "Flyers | 3 | 80"],
    ["3 x Flyer, 80", "Flyer | 3 | 80"],
    ["2 × Printed poster", "Printed poster | 2 | "],
    ["Lessons, 3, 40", "Lessons | 3 | 40"],
    ["- [x] **Site** 1.5 x 600", "Site | 1.5 | 600"],
  ])("reads %s", (text, line) => { expect(said(text)).toEqual([line]); });

  it.each(["Phase 2", "Hosting 120", "The site for March, 2026", "Call at 10:30", "Call with Sam, 6 May", "Room 5-10", "Version 2.1", "iPhone 15", "24/7 support", "Lunch for 3 at 12", "Shoot on 12 Dec", "Order no. 4411"])("leaves the number in “%s” with the words", (text) => {
    expect(said(text)).toEqual([`${text} | 1 | `]);
  });

  it("reads an amount with a space between its thousands whole, and guesses nothing where the first number may be of the words", () => {
    expect(["Photo shoot – 1 200 €", "Photo shoot: 1 200,50 €", "Flyers 3 x 1 200 €", "Hosting € 1 200"].flatMap((t) => said(t))).toEqual(["Photo shoot | 1 | 1 200", "Photo shoot | 1 | 1 200,50", "Flyers | 3 | 1 200", "Hosting | 1 | 1 200"]);
    expect(["Photo shoot 1 200 €", "Phase 2 500 €"].flatMap((t) => said(t))).toEqual(["Photo shoot 1 200 € | 1 | ", "Phase 2 500 € | 1 | "]);
  });

  it("never makes a price of what is taken off", () => {
    for (const t of ["Discount: -50", "Discount: - 50", "Discount -50 €", "Discount: −50,00 €", "Refund (-€50)", "Logo – -400"]) expect(said(t), t).toEqual([`${t.replace(/\($/, "")} | 1 | `]);
    expect(["Logo - 400", "Logo – 400", "Logo - €400"].flatMap((t) => said(t))).toEqual(Array(3).fill("Logo | 1 | 400"));
    expect(said("Logo\t1\t400\nDiscount\t1\t-50\nCredit\t-€20")).toEqual(["Logo | 1 | 400", "Discount -50 | 1 | ", "Credit -€20 | 1 | "]);
  });

  it("keeps the sign of another currency, so that the box refuses it and nothing is taken for the invoice's own", () => {
    expect(said("Hosting: $120")).toEqual(["Hosting | 1 | $120"]);
    expect(said("Hosting: ₹1,20,000/-", "INR")).toEqual(["Hosting | 1 | 1,20,000"]);
  });

  it("reads rows of a table, without the names of its columns, the sums of its rows and its total", () => {
    expect(said("Item\tQty\tPrice\tAmount\nLogo\t1\t400\t400\nFlyers\t3\t80\t240\nHosting\t120\nTotal\t\t\t760")).toEqual(["Logo | 1 | 400", "Flyers | 3 | 80", "Hosting | 1 | 120"]);
  });

  it("makes a line of each line, whole ones without a price too", () => {
    expect(said("Logo design: 400\n\n  - Two rounds of changes\n---\nTotal: 400")).toEqual(["Logo design | 1 | 400", "Two rounds of changes | 1 | "]);
    expect([isSeveral("Logo design"), isSeveral("Logo design\n"), isSeveral("Logo\nFlyer"), isSeveral("Logo\t400")]).toEqual([false, false, true, true]);
    expect(readPasted(Array.from({ length: 900 }, (_, i) => `Work ${i}a`).join("\n"), "EUR")).toHaveLength(200);
  });
});

describe("what another app hands over", () => {
  const sent = (data: unknown) => sentLines({ intent: "share.text", data }, "EUR")?.map((l) => `${l.what} | ${l.quantity} | ${l.price}`);
  it("takes a list whole, else the lines with a price, else the name", () => {
    expect(sent({ title: "Acme", text: "Agreed with Mara on Friday.\nLogo design: 400\nFlyers 3 x 80" })).toEqual(["Logo design | 1 | 400", "Flyers | 3 | 80"]);
    expect(sent({ title: "Acme", text: "- Logo design: 400\n- Two rounds of changes" })).toEqual(["Logo design | 1 | 400", "Two rounds of changes | 1 | "]);
    expect(sent({ title: "Acme", text: "- Logo design\n- Two flyers" })).toEqual(["Logo design | 1 | ", "Two flyers | 1 | "]);
    expect(sent({ title: "Workshop with Acme", text: "Tuesday, December 29, 2026, 2 – 4 PM\n\n- Bring the slides\n- Room 4" })).toEqual(["Workshop with Acme | 1 | "]);
    expect(sent({ text: "Logo design for the new shop" })).toEqual(["Logo design for the new shop | 1 | "]);
  });
  it("is nothing for anything else", () => {
    expect(sentLines({ new: true }, "EUR")).toBeNull();
    expect(sentLines(null, "EUR")).toBeNull();
    expect(sent({ text: 4 })).toBeUndefined();
    expect(sent({ text: "  " })).toEqual([]);
  });
});
