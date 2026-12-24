// The Browser's own reader under Bills' rules, on the ways real price pages are set out (seen on 24 December 2026; the names are
// invented). Every price on each page is changed in turn: the bill hears of its own new price or of nothing, never of another plan's.
import { describe, expect, it } from "vitest";
import { plansOn } from "../../browser/src/shop/core/plans";
import { type Costs, looked, pageOut, type PricePage } from "../src/pricePage";

const cost = (amount: number, unit: "month" | "year", currency = "USD"): Costs => ({ amount, currency, every: 1, unit });
/** `own`: the amount as the page writes it. */
const PAGES: { shape: string; own: string; bill: Costs; lines: string[] }[] = [
  { shape: "free months first, then the price", own: "€11.99", bill: cost(1199, "month", "EUR"), lines: ["Join with Premium.", "€0 for 3 months", "Premium", "Individual", "€0 for 3 months", "€11.99/month after", "1 Premium account", "Cancel anytime", "Premium", "Student", "€0 for 1 month", "€6.49/month after", "Premium", "Duo", "€15.99 / month", "2 Premium accounts", "Premium", "Family", "€19.99 / month", "Up to 6 Premium accounts"] },
  { shape: "name and price in one line, extras between", own: "$19.99", bill: cost(1999, "month"), lines: ["Plans", "Pricing (US Dollar)", "Standard with ads: $8.99 / month", "Standard: $19.99 / month", "Add 1 extra member for $7.99 / month with ads or $9.99 / month without ads", "Premium: $26.99 / month", "Add up to 2 extra members for $7.99 each / month with ads or $9.99 each / month without ads"] },
  { shape: "per month and per year under one name", own: "$6", bill: cost(600, "month"), lines: ["Individual", "1", "$6", "per month", "Pay yearly and save $12", "$5", "per month", "$60 for 12 months", "$4.75", "per month", "$114 for 24 months", "Try free for up to 30 days", "Duo", "2", "$10", "per month", "Pay yearly and save $24", "$8", "per month", "$96 for 12 months", "Family", "Up to 6", "$14", "per month", "$11", "per month", "$132 for 12 months"] },
  { shape: "the same page for a yearly bill", own: "$60", bill: cost(6000, "year"), lines: ["Individual", "1", "$6", "per month", "Pay yearly and save $12", "$5", "per month", "$60 for 12 months", "Try free for up to 30 days", "Duo", "2", "$10", "per month", "$8", "per month", "$96 for 12 months", "Family", "Up to 6", "$14", "per month", "$132 for 12 months"] },
  { shape: "two plans at one price", own: "$99", bill: cost(9900, "year"), lines: ["Bill me:", "Monthly", "Yearly", "Personal copy", "$99", "/year", "Free Trial", "Business copy", "$120", "/year", "Contact Sales"] },
];
const AMOUNT = /([€$])(\d+(?:\.\d\d)?)/g;
const read = (lines: readonly string[]) => ({ prices: plansOn({ url: "https://plans.example/pricing", title: "Plans", lines: [...lines], data: [] }) });
const raised = (amount: string): string => (Number(amount) * 1.2).toFixed(amount.includes(".") ? 2 : 0);

describe.each(PAGES)("a page with $shape", ({ own, bill, lines }) => {
  const first = looked({ url: "https://plans.example/pricing" } as PricePage, read(lines), bill, "2026-12-24"), base = pageOut(first, bill).mine ? first : null;
  const after = (now: string[]) => { let p = first; for (const day of ["2026-12-25", "2026-12-26"]) p = looked(p, read(now), bill, day); return pageOut(p, bill); };
  it("is followed without a question", () => { expect(base).not.toBeNull(); });
  it("tells of the bill's own new price, and never of another one", () => {
    const amounts = [...new Set(lines.flatMap((l) => [...l.matchAll(AMOUNT)].map((m) => m[0])))].filter((a) => !/^.0$/.test(a));
    for (const a of amounts) {
      const next = `${a[0]}${raised(a.slice(1))}`, now = lines.map((l) => l.replace(AMOUNT, (m) => (m === a ? next : m))), { change } = after(now);
      if (a === own) expect(change?.amount, `${a} to ${next}`).toBeCloseTo(Number(next.slice(1)));
      else expect(change, `${a} to ${next}`).toBeUndefined();
    }
  });
  it("claims nothing when every price moves at once, unless it is right", () => {
    const now = lines.map((l) => l.replace(AMOUNT, (_m, sign: string, n: string) => (n === "0" ? `${sign}0` : `${sign}${raised(n)}`))), { change } = after(now);
    if (change) expect(change.amount).toBeCloseTo(Number(raised(own.slice(1))));
  });
  it("claims nothing when the person's plan is taken off the page", () => {
    const at = lines.findIndex((l) => l.includes(own)), now = lines.filter((_l, i) => i !== at);
    expect(after(now).change).toBeUndefined();
  });
});
