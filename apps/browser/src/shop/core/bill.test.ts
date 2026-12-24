// What a page says of a bill, on made-up pages laid out as real ones are: plans, an order, an account page, an invoice, in several
// languages. What it must not say matters as much: no plan chosen for the person, no day guessed, no number of an account or a card.
import { describe, expect, it } from "vitest";
import { billOn, dayIn, type PageBill } from "./bill";

const TODAY = "2026-12-25";
const on = (lines: string[], x: { url?: string; title?: string; lang?: string; site?: string } = {}): PageBill | null =>
  billOn({ url: x.url ?? "https://www.tunes.example/plans", title: x.title ?? "Tunes", lines, data: [], ...(x.lang ? { lang: x.lang } : {}) }, { today: TODAY, ...(x.site === undefined ? {} : { site: x.site }) });
const day = (s: string, lang = "en-GB") => dayIn(s, { url: "https://a.example/", lines: [], ...(lang ? { lang } : {}) }, TODAY);

describe("a page of plans", () => {
  const PLANS = ["Choose your plan", "Solo", "₹119 / month", "1 account", "Duo", "₹149 / month", "Family", "₹179 / month", "Up to 6 accounts", "When do I pay?", "You pay on the same day each month."];
  it("gives every plan, chooses none, and says that anybody can see it", () => {
    const b = on(PLANS);
    expect(b).toMatchObject({ title: "Tunes", open: true });
    expect(b?.prices.map((p) => [p.plan, p.amount, p.currency, p.every, p.unit])).toEqual([["Solo", 11900, "INR", 1, "month"], ["Duo", 14900, "INR", 1, "month"], ["Family", 17900, "INR", 1, "month"]]);
    expect([b?.next, b?.said, b?.trial, b?.due]).toEqual([undefined, undefined, undefined, undefined]);
  });
  it("keeps a yearly plan yearly, and leaves out what is paid only at first", () => {
    const b = on(["Pro", "$5 per month", "$60 billed yearly", "First 3 months for $1 per month, then $7 per month"], { lang: "en-US" });
    expect(b?.prices.some((p) => p.unit === "year" && p.amount === 6000)).toBe(true);
    expect(b?.prices.some((p) => p.amount === 100 || p.intro)).toBe(false);
  });
  it("says nothing on a page that sells a thing once, or that sells nothing", () => {
    expect(on(["Desk lamp", "₹1,299", "Add to cart", "Delivery by 5 January", "EMI from ₹217/month"])).toBeNull();
    expect(on(["A walk by the river", "We met on 5 January 2027 and paid ₹40 for tea."])).toBeNull();
    expect(on(["Cart", "Total ₹599", "Total payable ₹599", "Checkout"])).toBeNull();
    expect(on([])).toBeNull();
  });
});

describe("a free trial", () => {
  it.each([
    ["Start your 30-day free trial", { days: 30 }], ["Try free for up to 14 days", { days: 14 }], ["1 month free, then ₹119", { months: 1 }], ["First month free", { months: 1 }], ["€0 for 3 months", { months: 3 }],
    ["Two weeks free", { days: 0 }], ["30 Tage kostenlos testen", { days: 30 }], ["1 mois gratuit", { months: 1 }], ["Prueba gratis durante 7 días", { days: 7 }],
  ])("%s", (line, want) => {
    const t = on([line, "Solo", "₹119 / month"])?.trial;
    if ("days" in want && want.days === 0) expect(t).toEqual({ days: 14 }); else expect(t).toEqual(want);
  });
  it("is left open when two plans have two, and is no free return", () => {
    expect(on(["Solo", "3 months free", "₹119 / month", "Student", "1 month free", "₹59 / month"])?.trial).toBeUndefined();
    expect(on(["Solo", "₹119 / month", "30 days free returns", "14-day money-back guarantee"])?.trial).toBeUndefined();
  });
  it("the person is on ends on a day, which is the first payment", () => {
    expect(on(["Your plan", "Solo", "₹119 / month", "Your free trial ends on 24 January 2027"])).toMatchObject({ trial: { until: "2027-01-24" }, next: "2027-01-24" });
  });
});

describe("the person's own subscription", () => {
  it("is read with the day of its next payment, and is not a page anybody can see", () => {
    const b = on(["Your plan", "Solo", "₹119 per month", "Next payment: 5 January 2027", "Visa ending in 4242", "Member since 5 March 2020"], { url: "https://www.tunes.example/account" });
    expect(b).toEqual({ title: "Tunes", prices: [expect.objectContaining({ amount: 11900, currency: "INR", unit: "month" })], next: "2027-01-05" });
    expect(JSON.stringify(b)).not.toMatch(/4242|2020/);
  });
  it("is the person's own also where no day can be read", () => {
    for (const l of ["Your current plan", "Mastercard ending in 4242", "Order summary", "Thank you for your order!"]) expect(on(["Solo", "₹119 / month", l])?.open, l).toBeUndefined();
    for (const l of ["Your plans, your way", "Order anything, any time", "Pay by card or UPI"]) expect(on(["Solo", "₹119 / month", l])?.open, l).toBe(true);
  });
  it("takes the day under its label, and before the words", () => {
    expect(on(["₹119 per month", "Next billing date", "Jan 5, 2027"])?.next).toBe("2027-01-05");
    expect(on(["On 5 January 2027 you will be charged ₹119 per month"])?.next).toBe("2027-01-05");
    expect(on(["₹119 per month", "Renews on 5 Jan"])?.next).toBe("2027-01-05");
  });
  it("reads it in other languages, where a dot follows the day", () => {
    expect(on(["Einzeln", "10,99 € pro Monat", "Nächste Zahlung am 5. Januar 2027"], { lang: "de" })).toMatchObject({ prices: [{ amount: 1099, currency: "EUR" }], next: "2027-01-05" });
    expect(on(["11,99 € par mois", "Prochain paiement : 5 janvier 2027"], { lang: "fr" })?.next).toBe("2027-01-05");
    expect(on(["₹119 per month. Next payment 5 January 2027. Then every month until 9 March 2027."])?.next).toBe("2027-01-05");
  });
  it("takes no day that is over or about something else", () => {
    for (const l of ["Last payment: 5 December 2026", "Next payment was 5 December 2026", "Renewed. Invoice date 5 January 2027", "Delivered 5 January 2027"]) expect(on(["₹119 per month", l])?.next, l).toBeUndefined();
  });
  it("puts a sum and how often it comes again together, for an order", () => {
    const b = on(["Thank you for your order", "Order no. 408-1234567-1234567", "Tunes Solo", "Order total: ₹1,189.00", "Renews every year on 24 December 2027"], { title: "Order 408-1234567-1234567 | Tunes", url: "https://pay.tunes.example/order" });
    expect(b).toEqual({ title: "Tunes", prices: [{ plan: "", amount: 118900, currency: "INR", every: 1, unit: "year" }], next: "2027-12-24" });
  });
});

describe("an invoice", () => {
  const BILL = ["City Power", "Consumer number 123456789012", "Bill date 20 December 2026", "Previous balance ₹980.00", "Amount due ₹1,240.50", "Due date 10 January 2027", "Amount after due date ₹1,290.50", "Minimum amount due ₹200.00", "Pay with card 4111 1111 1111 1111"];
  it("gives what is due and by when, once, and none of its numbers", () => {
    const b = on(BILL, { url: "https://www.citypower.example/bill/view", title: "Bill 123456789012", site: "City Power" });
    expect(b).toEqual({ title: "City Power", prices: [], due: { amount: 124050, currency: "INR" }, next: "2027-01-10" });
    expect(JSON.stringify(b)).not.toMatch(/\d{9}|4111/);
  });
  it("is none without the day it is due, or with two sums that could be it", () => {
    expect(on(["Amount due ₹1,240.50"])).toBeNull();
    expect(on(["Amount due ₹1,240.50", "Total due ₹1,900.00", "Due date 10 January 2027"])).toBeNull();
    expect(on(["Amount due ₹1,240.50", "Due date 10 January 2025"])).toBeNull();
  });
});

describe("the days pages write", () => {
  it.each([
    ["2027-01-05", "2027-01-05"], ["5 January 2027", "2027-01-05"], ["January 5th, 2027", "2027-01-05"], ["5th of Jan 2027", "2027-01-05"], ["05-Jan-2027", "2027-01-05"], ["Tue, 5 Jan", "2027-01-05"], ["31 Dec", "2026-12-31"], ["15/01/2027", "2027-01-15"], ["5/1/2027", "2027-01-05"], ["05.01.2027", "2027-01-05"], ["tomorrow", "2026-12-26"], ["in 12 days", "2027-01-06"],
  ])("%s", (text, want) => { expect(day(text)).toEqual({ day: want }); });
  it("reads the months of the page's language", () => {
    expect([day("5. März 2027", "de"), day("le 5 janvier 2027", "fr"), day("5 de enero de 2027", "es"), day("५ जनवरी 2027", "hi"), day("5 gennaio 2027", "it-IT")]).toEqual(["2027-03-05", "2027-01-05", "2027-01-05", "2027-01-05", "2027-01-05"].map((d) => ({ day: d })));
  });
  it("gives a day that can be two as it is written, unless the page says which country it is from", () => {
    expect([day("5/1/2027", "en"), day("5/1/2027", ""), day("5/1/2027", "en-CA")]).toEqual([{ said: "5/1/2027" }, { said: "5/1/2027" }, { said: "5/1/2027" }]);
    expect(day("5/1/2027", "en-US")).toEqual({ day: "2027-05-01" });
    expect([day("1/25/2027", "en"), day("25/1/2027", "en"), day("1/1/2027", "en")]).toEqual([{ day: "2027-01-25" }, { day: "2027-01-25" }, { day: "2027-01-01" }]);
    expect(on(["$9.99 per month", "Next payment 5/1/2027"], { lang: "en" })).toMatchObject({ said: "5/1/2027" });
    expect(on(["₹119 per month", "Next payment 5/1/2027"], { lang: "en" })).toMatchObject({ next: "2027-01-05" });
  });
  it("reads no day in amounts, versions, times and days that are not there", () => {
    for (const s of ["₹1,299.00", "v1.2.27.4", "10:30", "31 February 2027", "2027", "may be charged 5", "44/1/2027", "4111-1111-1111-1111"]) expect(day(s), s).toBeNull();
  });
});

describe("what the service is called", () => {
  it.each([
    [{ site: "Tunes Premium" }, "Tunes Premium"], [{ title: "Bitwarden Pricing: plans", url: "https://bitwarden.com/pricing" }, "Bitwarden"], [{ title: "Pricing", url: "https://www.fastmail.com/pricing" }, "Fastmail"],
    [{ title: "Plans | Hindi News", url: "https://shop.hindinews.co.in/plans" }, "Hindi News"], [{ site: "ann@mail.example 9876543210", title: "Bill 9876543210", url: "https://power.example/" }, "Power"], [{ site: "The best music. For everyone, everywhere, always on your phone.", title: "Tunes" }, "Tunes"],
  ])("%o", (x, want) => { expect(on(["₹119 per month"], x)?.title).toBe(want); });
});

it("reads the long page of a site that has everything on it in little time", () => {
  const lines = Array.from({ length: 3000 }, (_, i) => `Line ${i} is due on nothing and renews at ${i % 60} minutes, payment due ${i} days free trial until later 5/${i % 40}/2027`);
  const t = performance.now(); on(lines); expect(performance.now() - t).toBeLessThan(1500);
});
