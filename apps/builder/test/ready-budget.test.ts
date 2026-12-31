// @vitest-environment happy-dom
// Monthly budget: which month its figures are about.
import { expect, it, vi } from "vitest";
import { type By, desk } from "./readyDesk";

const spent = (by: By, date: string, amount: number, category?: string) => by.kept.spending?.add({ what: `Food on ${date}`, amount, date, category, paid: "Paid" });

it("Categories says so when its figures are about another month", () => desk("budget", async (by) => {
  const now = new Date(), last = new Date(now.getFullYear(), now.getMonth() - 1, 15), words = last.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const food = by.kept.categories?.add({ name: "Food", monthlyLimit: 100 })?.id;
  spent(by, `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}-15`, 120, food);
  await by.press("Categories");
  expect(by.text("#categories-list")).toContain("$0 of $100$100 left");
  await by.press("Overview");
  await by.press("Previous month");
  await by.press("Categories");
  expect(by.text("#categories-list")).toContain(`$120 of $100 · ${words}`);
  await by.press("Overview");
  await by.press("Next month");
  await by.press("Categories");
  expect(by.text("#categories-list")).toContain("$0 of $100$100 left");
}), 60_000);

it("an app that stayed open over New Year is about January", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 16, 0) });
  try {
    await desk("budget", async (by) => {
      spent(by, "2026-12-30", 80);
      await by.press("Overview");
      expect(by.text("#overview")).toMatch(/December 2026.*Spent\$80/);
      vi.setSystemTime(new Date(2027, 0, 1, 8, 0));
      spent(by, "2027-01-01", 5);
      await by.press("Expenses");
      await by.press("Overview");
      expect(by.text("#headline")).toBe("$5 spent in January 2027");
      expect(by.text("#overview")).toMatch(/January 2027.*Spent\$5/);
      await by.press("Previous month");
      expect(by.text("#overview")).toMatch(/December 2026.*Spent\$80/);
    });
  } finally { vi.useRealTimers(); }
}, 60_000);
