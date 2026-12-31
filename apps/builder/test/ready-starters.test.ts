// @vitest-environment happy-dom
// New starters: a first day that moves, over the turn of the year.
import { expect, it, vi } from "vitest";
import starters from "../src/core/ready/pages/starters";
import { use } from "./readyHands";

it("takes back the first day with the steps that moved with it", { timeout: 20_000 }, async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-31T15:00") });
  try {
    await use(starters, async (by) => {
      const own = () => by.kept.steps!.all().filter((s) => !s.demo).map((s) => `${s.step} ${s.due}`).sort();
      await by.press("Somebody new");
      await by.fill({ name: "Noor Ali", start: "2027-01-11" });
      const planned = own();
      expect(planned.join()).toContain("2027-01-11");
      await by.press("Change");
      await by.fill({ start: "2027-01-18", role: "Baker" });
      expect(own().join()).toContain("2027-01-18");
      expect(by.text("#one-day")).toBe("Starts in 18 days");
      await by.press("Undo");
      expect(own()).toEqual(planned);
      expect(by.text("#one-day")).toBe("Starts in 11 days");
    });
  } finally { vi.useRealTimers(); }
});
