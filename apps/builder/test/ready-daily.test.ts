// @vitest-environment happy-dom
// Daily numbers: weeks side by side.
import { afterEach, expect, it, vi } from "vitest";
import daily from "../src/core/ready/pages/daily";
import { drawn, use } from "./readyHands";

afterEach(() => { vi.useRealTimers(); });

it("a week with days off at New Year is compared on the days that are in both weeks", { timeout: 60_000 }, async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 4, 9, 0) });
  await use(daily, async (by) => {
    const { branches, days } = by.kept as Required<typeof by.kept>, north = branches?.add({ name: "North" }).id;
    // Four days of 110 after seven of 100.
    for (let n = 21; n <= 31; n++) days?.add({ branch: north, day: `2026-12-${n}`, card: n < 28 ? 100 : 110 });
    await drawn();
    await by.press("Last 8 weeks");
    expect(by.every("#weeks tr").slice(1, 3).map((r) => [...r.children].slice(1).map((c) => c.textContent))).toEqual([["440", "440", "10% more"], ["700", "700", ""]]);
  });
});
