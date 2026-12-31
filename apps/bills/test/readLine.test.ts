import { describe, expect, it } from "vitest";
import { newBill, paymentsIn } from "../src/core";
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
    ["Gym 30 every week from 1 jan", { name: "Gym", amount: 30, howOften: "1 week", next: "2027-01-01" }],
    ["Tax 500 on 15 march", { name: "Tax", amount: 500, howOften: "1 month", next: "2027-03-15" }],
    ["Tax 500 monthly from 31 march", { name: "Tax", amount: 500, howOften: "1 month", next: "2027-03-31" }],
    ["Club 20 every week from 3 dec", { name: "Club", amount: 20, howOften: "1 week", next: "2026-12-24" }],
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
    ["Council tax 140 for 10 months", { name: "Council tax", amount: 140, howOften: "1 month", next: "2027-01-24", ends: "2027-10-24" }],
    ["Loan 250 until June 2027", { name: "Loan until June 2027", amount: 250, howOften: "1 month", next: "2027-01-24" }],
  ])("%s", (line, want) => { expect(bill(line)).toEqual(want); });
  it("takes the day after “until” for its end, never for the next payment", () => {
    expect(bill("Car loan 250 monthly until 31 Dec 2027")).toEqual({ name: "Car loan", amount: 250, howOften: "1 month", next: "2027-01-24", ends: "2027-12-31" });
    expect(bill("Car loan 250 on the 5th till june 5")).toEqual({ name: "Car loan", amount: 250, howOften: "1 month", next: "2027-01-05", ends: "2027-06-05" });
    expect(bill("Gym 30 every week from 1 jan, ends 2027-03-01")).toEqual({ name: "Gym", amount: 30, howOften: "1 week", next: "2027-01-01", ends: "2027-03-01" });
    const r = readBillLine("Car loan 250 monthly until 31 Dec 2027", USD, TODAY);
    expect(r.ok && readingText(r)).toBe("every month, next on 24 January 2027, until 31 December 2027");
    expect(help("Loan 250 until 30 feb 2027")).toBe("Write a day that is in the calendar, like 5 March.");
    expect(help("Loan 250 on 5 june until 3 jan")).toBe("It ends before its next payment, on 5 June 2027. Write a later end, or the day of the next payment.");
  });
  it("ends after as many payments, or as long, as the line says", () => {
    const on = (line: string, today = TODAY) => { const r = readBillLine(line, USD, today); if (!r.ok) throw new Error(r.help); return paymentsIn(newBill("b", r.bill, USD, today), today, "2032-12-31").map((p) => p.date); };
    expect(on("Loan 250 on the 31st for 12 payments")).toHaveLength(12); expect(on("Loan 250 on the 31st for 12 payments").at(-1)).toBe("2027-11-30");
    expect(on("Loan 250 for 12 months", "2026-12-31")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31", "2027-08-31", "2027-09-30", "2027-10-31", "2027-11-30", "2027-12-31"]);
    expect(on("Course 40 every 2 weeks for three months from 5 jan")).toEqual(["2027-01-05", "2027-01-19", "2027-02-02", "2027-02-16", "2027-03-02", "2027-03-16", "2027-03-30"]);
    expect(on("Sofa 90 monthly on the 5th for 3 instalments")).toEqual(["2027-01-05", "2027-02-05", "2027-03-05"]);
    expect(bill("Music 10 free for 3 months")).not.toHaveProperty("ends");
  });
  it("knows more ways to say how often", () => {
    const often = (line: string) => { const b = bill(line); return [b.name, b.howOften]; };
    expect(["Milk 2 every day", "Milk 2 a day", "Paper 1 per day"].map(often)).toEqual([["Milk", "1 day"], ["Milk", "1 day"], ["Paper", "1 day"]]);
    expect(["Tax 80 semi-annually", "Tax 80 biannual", "Magazine 5 every five weeks", "Water 60 every one month"].map(often)).toEqual([["Tax", "6 month"], ["Tax", "6 month"], ["Magazine", "5 week"], ["Water", "1 month"]]);
    expect(bill("Rent 900 end of month")).toMatchObject({ name: "Rent", next: "2026-12-31" }); expect(bill("Rent 900 on the first")).toMatchObject({ name: "Rent", next: "2027-01-01" });
    expect(bill("Rent 900 on the first floor")).toMatchObject({ name: "Rent on the first floor" });
  });
  it("asks instead of taking for every month what is not, and never takes the number of payments for the amount", () => {
    expect(help("Lunch 8 every weekday")).toContain("weekends");
    for (const s of ["Loan 250 x 12", "Loan 12 x 250", "Loan $250 x12"]) expect(help(s), s).toBe("Write what one payment is, and how many there are like “for 12 payments”.");
    expect(bill("Xbox 2x controller 15")).toMatchObject({ name: "Xbox 2x controller", amount: 15 });
  });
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
  it("keeps the 29th and the 30th when the first payment falls in February", () => {
    const on = (line: string, today: string) => { const r = readBillLine(line, USD, today); if (!r.ok) throw new Error(r.help); return paymentsIn(newBill("b", r.bill, USD, today), today, "2027-06-30").map((p) => p.date); };
    expect(on("Rent 900 on the 30th", "2027-02-10")).toEqual(["2027-02-28", "2027-03-30", "2027-04-30", "2027-05-30", "2027-06-30"]);
    expect(on("Rent 900 on the 29th", "2027-02-10").slice(0, 2)).toEqual(["2027-02-28", "2027-03-29"]);
    expect(on("Rent 900 monthly from 30 January", "2027-02-10").slice(0, 2)).toEqual(["2027-02-28", "2027-03-30"]);
    expect(on("Rent 900 on the 28th", "2027-02-10").slice(0, 2)).toEqual(["2027-02-28", "2027-03-28"]);
    expect(on("Loan 100 on the 31st", "2027-02-10").slice(0, 2)).toEqual(["2027-02-28", "2027-03-31"]);
  });
  it("never takes the number of a day it cannot use for the amount", () => {
    for (const s of ["Rent 900 31 feb", "Rent 900 feb 30", "Rent 900 31 april", "Rent 900 dec 32", "Rent 900 jan 2027"]) expect(help(s), s).toBe("Write a day that is in the calendar, like 5 March.");
    for (const s of ["Rent 900 25.12.2026", "Rent 900 25-12-2026", "Rent 900 2026-02-30"]) expect(help(s), s).toBe("Write the day with its month in words, like 5 March.");
    expect(help("Rent 900 5 jan 28")).toBe("Write the year in full, like 5 March 2027.");
    expect(bill("Rent 900 dec 30")).toMatchObject({ name: "Rent", amount: 900, next: "2026-12-30" });
    expect(bill("Rent 900 in 2 weeks")).toMatchObject({ name: "Rent", amount: 900, next: "2027-01-07" });
    expect(bill("Trial 15 in 3 days")).toMatchObject({ name: "Trial", amount: 15, next: "2026-12-27" });
    // The only other number is the amount, and one without a day beside it is a name.
    expect(bill("Gym 40 dec")).toMatchObject({ amount: 40 });
    expect(bill("Netflix 5 jan 15")).toMatchObject({ name: "Netflix", amount: 15, next: "2027-01-05" });
  });
  it("knows what comes twice a year, every few years, and every other Friday", () => {
    for (const s of ["Insurance 300 semi-annual", "Insurance 300 semiannually", "Insurance 300 bi-annually", "Insurance 300 twice a year", "Insurance 300 2 times a year"]) expect(bill(s), s).toMatchObject({ name: "Insurance", amount: 300, howOften: "6 month" });
    expect(bill("Filter 20 every five years")).toMatchObject({ name: "Filter", howOften: "5 year" });
    expect(bill("Water 12 every 2nd month on the 30th")).toMatchObject({ name: "Water", amount: 12, howOften: "2 month", next: "2026-12-30" });
    expect(bill("Cleaner 40 every other friday")).toMatchObject({ name: "Cleaner", howOften: "2 week", next: "2026-12-25" });
  });
  it("does not take what is paid several times a month for once a month", () => {
    for (const s of ["Loan 50 twice a month", "Loan 50 semi-monthly on the 1st", "Milk 5 bimonthly", "Gym 9 3 times a week", "Rent 900 on the 1st and 15th", "Milk 2 every monday and friday"]) expect(help(s), s).toBe("Write a line for each payment, like “Music 11 monthly on the 5th”, or say how often in other words, like “every 2 months”.");
    expect(bill("News 4 biweekly")).toMatchObject({ howOften: "2 week" });
  });
  it("asks for an amount it could only take a part of", () => {
    for (const s of ["Rent 2 lakh", "Rent ₹1.5 lakh", "Flat 2.5 cr a year", "Rent 50 k", "Rent 50k", "Rent 5 thousand"]) expect(help(s, INR), s).toBe("Write the whole amount in figures, like 150000.");
    for (const s of ["Miete 1 234,56", "Miete € 1 234", "Miete €1 234.50 monthly", "Miete 1 234.50"]) expect(help(s, EUR), s).toBe("Write the amount without spaces, like 1234.50.");
    expect(bill("Office 365 120.50")).toMatchObject({ name: "Office 365", amount: 120.5 });
    expect(bill("Rent ₹1,50,000/- on the 1st", INR)).toMatchObject({ name: "Rent", amount: 150000 });
    expect(bill("Rent rs 500/-", INR)).toMatchObject({ name: "Rent", amount: 500 });
  });
  it("never takes another currency for its own, also with a space between", () => {
    for (const s of ["Hotel € 500", "Hotel 500 €", "Hotel 500 EUR", "EUR 500 hotel"]) expect(help(s), s).toMatch(/^Amounts here are in US dollars/);
    expect(bill("VPN $ 5 monthly")).toMatchObject({ name: "VPN", amount: 5 });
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
