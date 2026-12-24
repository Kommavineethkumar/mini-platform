import { describe, expect, it } from "vitest";
import { plansOn, type PlanPrice } from "./plans";

const say = (p: PlanPrice) => `${p.plan || "-"} | ${p.amount} ${p.currency}${p.guessed ? "?" : ""} | ${p.every} ${p.unit}${p.intro ? " intro" : ""}${p.tax ? ` ${p.tax}` : ""}${p.each ? " each" : ""}`;
const plans = (text: string, o: { url?: string; lang?: string; data?: unknown[] } = {}) => plansOn({ url: o.url ?? "https://service.example/in/plans", lang: o.lang ?? "en", lines: text.split("\n"), ...(o.data ? { data: o.data } : {}) }).map(say);

describe("the plans of a price page", () => {
  it("cards with a name, a price and a period", () => {
    expect(plans("Choose your plan\nIndividual\n₹119 / month\n1 account\nCancel anytime\nDuo\n₹149 / month\n2 accounts\nFamily\n₹179 / month")).toEqual(["Individual | 11900 INR | 1 month", "Duo | 14900 INR | 1 month", "Family | 17900 INR | 1 month"]);
  });
  it("a period on a line of its own, a badge and a line about whom it is for", () => {
    expect(plans("Most popular\nPro\nFor growing teams\n$12\nper user / month\nGet started\nPriority support\nBusiness\nFor large teams\n$20\nper user / month", { url: "https://tool.example/pricing", lang: "en-US" })).toEqual(["Pro | 1200 USD | 1 month each", "Business | 2000 USD | 1 month each"]);
  });
  it("a price for the first months is not the plan's price", () => {
    expect(plans("Individual\n₹0 for 1 month, then ₹119/month")).toEqual(["Individual | 11900 INR | 1 month"]);
    expect(plans("Plus\n₹99 for 3 months, then ₹199/month")).toEqual(["Plus | 9900 INR | 3 month intro", "Plus | 19900 INR | 1 month"]);
    expect(plans("Try 3 months for €10.99, then €10.99/month", { lang: "en", url: "https://x.example" })).toEqual(["- | 1099 EUR | 3 month intro", "- | 1099 EUR | 1 month"]);
    expect(plans("Basic\n₹49 for the first month\n₹149/month after that")).toEqual(["Basic | 4900 INR | 1 month intro", "Basic | 14900 INR | 1 month"]);
  });
  it("a real layout: an offer, a year paid once and what it comes to a month, a student's plan", () => {
    expect(plans("₹99 for 3 months\nPremium\nStandard\n₹99 for 3 months\n₹139/month after\n1 Standard account\nDownload to listen offline\nVery high audio quality (up to ~320kbps)\nCancel anytime\nTry 3 months for ₹99\nPremium\nStandard\nPay once in advance, top up when you want. Does not auto-renew.\n₹1,390 for 1 yearEquivalent to ₹115.84 per month\nSave ₹278\nOne-time payment\nPremium\nPlatinum\n₹299 / month\nMix your playlists\nPremium\nStudent\n₹69 for 2 months\n₹69/month after")).toEqual([
      "- | 9900 INR | 3 month", "Standard | 9900 INR | 3 month intro", "Standard | 13900 INR | 1 month", "- | 9900 INR | 3 month intro", "Standard | 139000 INR | 1 year", "Platinum | 29900 INR | 1 month", "Student | 6900 INR | 2 month intro", "Student | 6900 INR | 1 month",
    ]);
  });
  it("a year billed once, with what it comes to a month beside the real monthly price", () => {
    expect(plans("Pro\nGive your daily routines structure\nUS $5 per month\n$60 billed yearly $7 per month\nbilled monthly\nEverything in Beginner, plus:", { url: "https://todo.example/pricing", lang: "en-US" })).toEqual(["Pro | 6000 USD | 1 year", "Pro | 700 USD | 1 month"]);
  });
  it("months sold in one go", () => { expect(plans("Mobile\n₹499 for 3 months\n₹1,499 per year")).toEqual(["Mobile | 49900 INR | 3 month", "Mobile | 149900 INR | 1 year"]); });
  it("by the month and by the year", () => {
    expect(plans("Cloud 200 GB\nMonthly\n€2.99\nYearly\n€29.99", { url: "https://cloud.example" })).toEqual(["Cloud 200 GB | 299 EUR | 1 month", "Cloud 200 GB | 2999 EUR | 1 year"]);
    expect(plans("Annual plan: ₹1,189\nMonthly plan: ₹119")).toEqual(["- | 118900 INR | 1 year", "- | 11900 INR | 1 month"]);
  });
  it("a month's price that is billed by the year is left out, and the year's is kept", () => {
    expect(plans("Pro\n€8.25 / month, billed annually\n€99 / year", { url: "https://tool.example" })).toEqual(["Pro | 9900 EUR | 1 year"]);
    expect(plans("Pro\n€8.25 / month\nbilled annually", { url: "https://tool.example" })).toEqual([]);
  });
  it("says what the page says about tax", () => {
    expect(plans("Pro\n₹499 / month + GST")).toEqual(["Pro | 49900 INR | 1 month without"]);
    expect(plans("Solo\n9,99 € pro Monat\nTeam\n19,99 € pro Monat\nAlle Preise inkl. MwSt.", { lang: "de", url: "https://dienst.example.de" })).toEqual(["Solo | 999 EUR | 1 month with", "Team | 1999 EUR | 1 month with"]);
  });
  it("other languages and currencies", () => {
    expect(plans("Standard\n13,49 €/mois", { lang: "fr", url: "https://video.example.fr" })).toEqual(["Standard | 1349 EUR | 1 month"]);
    expect(plans("スタンダード\n¥1,590/month", { lang: "ja", url: "https://video.example.jp" })).toEqual(["スタンダード | 1590 JPY | 1 month"]);
  });
  it("a dollar nobody names is taken as a US one, and says so", () => { expect(plans("Plus\n$20 / month", { url: "https://chat.example/pricing" })).toEqual(["Plus | 2000 USD? | 1 month"]); });
  it("leaves out what is no plan", () => {
    expect(plans("Kettle\n₹943\nNo Cost EMI from ₹167/month\n₹167 x 6 months\nSave ₹200 a year\nWas ₹199 / month\nDelivery ₹40 per month")).toEqual([]);
    expect(plans("Free\n₹0 / month\nEnterprise\nContact sales")).toEqual([]);
  });
  it("what only the shop's data states", () => {
    const data = [{ "@type": "Product", name: "Tune Premium", offers: [{ "@type": "Offer", name: "Student", price: 59, priceCurrency: "INR", priceSpecification: { "@type": "UnitPriceSpecification", price: 59, priceCurrency: "INR", billingDuration: "P1M" } }] }];
    expect(plans("Tune Premium", { data })).toEqual(["Tune Premium | 5900 INR | 1 month"]);
  });
  it("holds a page of thousands of prices to its limit", () => { expect(plans(Array.from({ length: 3000 }, (_, i) => `Plan ${"abcdefghij"[i % 10]}${i}\n₹${i + 1} / month`).join("\n"))).toHaveLength(40); });
});
