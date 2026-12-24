import { describe, expect, it } from "vitest";
import { lineExample, readBillLine, readingText } from "../src/readLine";

const INR = { code: "INR", scale: 2 }, USD = { code: "USD", scale: 2 }, JPY = { code: "JPY", scale: 0 }, EUR = { code: "EUR", scale: 2 };
const TODAY = "2026-12-24"; // a Thursday
const bill = (line: string, cash = USD) => { const r = readBillLine(line, cash, TODAY); if (!r.ok) throw new Error(`${line}: ${r.help}`); return r.bill; };
const help = (line: string, cash = USD) => { const r = readBillLine(line, cash, TODAY); return r.ok ? `read as ${JSON.stringify(r.bill)}` : r.help; };

describe("a bill in one line", () => {
  it.each([
    ["Netflix 649 monthly on the 5th", { name: "Netflix", amount: 649, howOften: "1 month", next: "2027-01-05" }],
    ["rent 900 on the 1st", { name: "Rent", amount: 900, howOften: "1 month", next: "2027-01-01" }],
    ["$12.99 music every month on 28", { name: "Music", amount: 12.99, howOften: "1 month", next: "2026-12-28" }],
    ["Gym 30 on the 24th of every month", { name: "Gym", amount: 30, howOften: "1 month", next: "2026-12-24" }],
    ["Car insurance 480 a year, 3 March", { name: "Car insurance", amount: 480, howOften: "1 year", next: "2027-03-03" }],
    ["Domain 14.50 yearly from 3 Dec", { name: "Domain", amount: 14.5, howOften: "1 year", next: "2027-12-03" }],
    ["Phone 25 from 3 dec", { name: "Phone", amount: 25, howOften: "1 month", next: "2027-01-03" }],
    ["Water 60 every 3 months next March 2nd", { name: "Water", amount: 60, howOften: "3 month", next: "2027-03-02" }],
    ["Cleaner 40 every other week from tomorrow", { name: "Cleaner", amount: 40, howOften: "2 week", next: "2026-12-25" }],
    ["Swimming 8 every Friday", { name: "Swimming", amount: 8, howOften: "1 week", next: "2026-12-25" }],
    ["Office 365 99 yearly on 5 june", { name: "Office 365", amount: 99, howOften: "1 year", next: "2027-06-05" }],
    ["iCloud 2TB $9.99/month 15th", { name: "iCloud 2TB", amount: 9.99, howOften: "1 month", next: "2027-01-15" }],
    ["School fee 200 once 9 jan", { name: "School fee", amount: 200, howOften: "once", next: "2027-01-09" }],
    ["Rent 900 on 2027-02-01", { name: "Rent", amount: 900, howOften: "1 month", next: "2027-02-01" }],
  ])("%s", (line, want) => { expect(bill(line)).toEqual(want); });

  it.each([
    ["Car insurance 600 a year in march", { name: "Car insurance", amount: 600, howOften: "1 year", next: "2027-03-01" }],
    ["Boiler service 90 once a year in October", { name: "Boiler service", amount: 90, howOften: "1 year", next: "2027-10-01" }],
    ["Insurance 480 every april", { name: "Insurance", amount: 480, howOften: "1 year", next: "2027-04-01" }],
    ["Car tax 180 in may", { name: "Car tax", amount: 180, howOften: "1 year", next: "2027-05-01" }],
    ["TV licence 170 yearly, june", { name: "TV licence", amount: 170, howOften: "1 year", next: "2027-06-01" }],
    ["Gym 40 quarterly in feb", { name: "Gym", amount: 40, howOften: "3 month", next: "2027-02-01" }],
    ["Phone 25 from may", { name: "Phone", amount: 25, howOften: "1 month", next: "2027-05-01" }],
    ["Domain 12 a year in december", { name: "Domain", amount: 12, howOften: "1 year", next: "2026-12-24" }],
    ["Passport 130 once in june 2028", { name: "Passport", amount: 130, howOften: "once", next: "2028-06-01" }],
  ])("%s: a month alone is its first day", (line, want) => { expect(bill(line)).toEqual(want); });
  it.each([
    ["Amazon Prime 139 annual", { name: "Amazon Prime", amount: 139, howOften: "1 year", next: "2027-12-24" }],
    ["Domain $12 per annum", { name: "Domain", amount: 12, howOften: "1 year", next: "2027-12-24" }],
    ["Rent 1200 first of the month", { name: "Rent", amount: 1200, howOften: "1 month", next: "2027-01-01" }],
    ["Cleaner 60 on fridays", { name: "Cleaner", amount: 60, howOften: "1 week", next: "2026-12-25" }],
    ["Cleaner 60 every fri", { name: "Cleaner", amount: 60, howOften: "1 week", next: "2026-12-25" }],
    ["Council tax 140 for 10 months", { name: "Council tax for 10 months", amount: 140, howOften: "1 month", next: "2027-01-24" }],
    ["Loan 250 until June 2027", { name: "Loan until June 2027", amount: 250, howOften: "1 month", next: "2027-01-24" }],
  ])("%s", (line, want) => { expect(bill(line)).toEqual(want); });
  it("leaves words alone that only look like a day", () => {
    expect(bill("Sun cream club 20")).toMatchObject({ name: "Sun cream club", howOften: "1 month" });
    expect(bill("Marching band 20")).toMatchObject({ name: "Marching band" });
    expect(bill("May 20")).toMatchObject({ name: "May", amount: 20 });
    expect(help("Phone 12 months")).toContain("Add the amount");
  });

  it("reads amounts as the currency writes them", () => {
    expect(bill("Rent ₹12,500 on the 1st", INR).amount).toBe(12500);
    expect(bill("rs 649 netflix", INR)).toMatchObject({ name: "Netflix", amount: 649 });
    expect(bill("Miete 1.250,50 monthly", EUR).amount).toBe(1250.5);
    expect(bill("Gym 8000", JPY).amount).toBe(8000);
  });
  it("assumes a month where nothing is said, and a full round before the first payment", () => {
    expect(bill("Netflix 10")).toMatchObject({ howOften: "1 month", next: "2027-01-24" });
    expect(bill("Insurance 300 yearly")).toMatchObject({ next: "2027-12-24" });
    expect(bill("Cleaner 40 weekly")).toMatchObject({ next: "2026-12-31" });
    expect(readBillLine("Netflix 10", USD, TODAY)).toMatchObject({ ok: true, dated: false });
  });
  it("keeps an amount that changes as an estimate, and the last day of the month as that", () => {
    expect(bill("Electricity about 60 on the 12th")).toEqual({ name: "Electricity", amount: 60, howOften: "1 month", next: "2027-01-12", changesEachTime: true });
    expect(readBillLine("Loan 100 on the 31st", USD, "2027-02-03")).toMatchObject({ bill: { next: "2027-02-28", lastDayOfMonth: true } });
    expect(bill("Loan 100 last day of the month")).toMatchObject({ name: "Loan", next: "2026-12-31" });
  });
  it("keeps the 31st when the first payment falls in a shorter month", () => {
    expect(readBillLine("Netflix 10", USD, "2027-01-31")).toMatchObject({ bill: { next: "2027-02-28", lastDayOfMonth: true } });
    expect(readBillLine("Loan 100 monthly from 31 January", USD, "2027-02-10")).toMatchObject({ bill: { next: "2027-02-28", lastDayOfMonth: true } });
    expect(readBillLine("Netflix 10", USD, "2027-01-28")).toMatchObject({ bill: { next: "2027-02-28" } });
    expect(readBillLine("Netflix 10", USD, "2027-01-28")).not.toHaveProperty("bill.lastDayOfMonth");
  });
  it("says what is missing", () => {
    expect(help("Rent")).toBe("Add the amount, like Music 11 monthly on the 5th.");
    expect(help("649", INR)).toBe("Say what it is for, like Music 119 monthly on the 5th.");
    expect(help("Rent €900")).toContain("without €");
    expect(help("Rent 900 5/3")).toBe("Write the day with its month in words, like 5 March.");
    expect(help("School fee 200 once")).toBe("Say on which day it is due, like 5 March.");
    expect(readBillLine(lineExample(JPY), JPY, TODAY).ok).toBe(true);
  });
  it("says how it was read", () => {
    const r = readBillLine("Netflix 649 monthly on the 5th", INR, TODAY);
    expect(r.ok && readingText(r)).toBe("every month, next on 5 January 2027");
  });
});
