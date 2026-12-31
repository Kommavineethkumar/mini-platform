// @vitest-environment happy-dom
// The currency of a ready-made app: kept with its records, so that everybody who shares them reads the same amounts.
import { describe, expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { desk } from "./readyDesk";
import { openApp } from "./smokeRun";

interface Kept { all(): { id: string; demo?: true; currency?: string }[]; add(v: object): { id: string }; update(id: string, v: object): void }
const drawn = () => new Promise((r) => setTimeout(r, 30));

describe("the currency of a ready-made app", () => {
  // What somebody adds first, and where the amounts of the app are.
  it.each([
    ["stock", "items", { item: "Soap", inStock: 2, price: 1234 }],
    ["orders", "orders", { customer: "Cedar Bakery" }],
    ["hours", "clients", { name: "Cedar Bakery", hourlyRate: 1234 }],
    ["contracts", "contracts", { contract: "Cleaning", yearlyCost: 1234, renewsOn: "2099-03-01", daysOfNotice: 30 }],
    ["budget", "categories", { name: "Food", monthlyLimit: 1234 }],
  ])("%s keeps it with the records", { timeout: 30_000 }, async (id, table, values) => {
    const { html } = await makeReady(id);
    const { win, close } = await openApp(html.replace("const MAIN = ", "window.kept = TABLES;\nconst MAIN = "), {});
    try {
      const tables = (win as unknown as { kept: Record<string, Kept> }).kept, kept = tables[table] as Kept;
      if (id === "contracts") Object.assign(values, { supplier: tables.suppliers?.add({ name: "Clear Water" }).id });
      const pick = win.document.querySelector("#currency select") as unknown as HTMLSelectElement;
      const own = () => kept.all().filter((r) => !r.demo).map((r) => r.currency);
      expect(pick.value).toBe("USD");
      // What a teammate added in another country decides, not what this computer is set to.
      const first = kept.add({ ...values, currency: "EUR" });
      await drawn();
      expect(pick.value).toBe("EUR");
      // One written by hand that is no currency is passed over.
      kept.update(first.id, { currency: "Euro" });
      await drawn();
      expect(pick.value).toBe("USD");
      kept.add(values);
      pick.value = "GBP";
      pick.dispatchEvent(new win.Event("change") as unknown as Event);
      await drawn();
      expect(own()).toEqual(["GBP", "GBP"]);
      expect(win.document.body.textContent).not.toMatch(/€1,234|\$1,234/);
    } finally { await close(); }
  });

  it("goes with the archived ones too, so one that is brought back does not change it", { timeout: 30_000 }, () => desk("stock", async (by) => {
    const items = by.kept.items as unknown as Kept & { archive(id: string): void; unarchive(id: string): void };
    const old = items.add({ item: "Soap", inStock: 2, price: 5, currency: "USD" });
    items.add({ item: "Tea", inStock: 2, price: 5, currency: "USD" });
    items.archive(old.id);
    await drawn();
    await by.pick("Currency", "EUR");
    items.unarchive(old.id);
    await drawn();
    expect((by.win.document.querySelector("#currency select") as unknown as HTMLSelectElement).value).toBe("EUR");
  }));
});
