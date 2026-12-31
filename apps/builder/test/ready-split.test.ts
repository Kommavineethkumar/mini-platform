// @vitest-environment happy-dom
// Shared costs: what was typed stays the same through another currency, another person and a night.
import { afterEach, expect, it, vi } from "vitest";
import split from "../src/core/ready/pages/split";
import { drawn, use } from "./readyHands";

const people = ["Ana", "Ben", "Caro"].map((name, tone) => ({ id: name[0]?.toLowerCase(), name, tone }));
const trip = (costs: object[]) => ({ "app:groups": [{ id: "g", name: "Trip", cur: "USD", people, costs }], "app:group": "g" });
afterEach(() => { vi.useRealTimers(); });

it("another currency picked by mistake costs no cents: they are back with the right one", () => use(split, async (by) => {
  await by.press("People");
  by.type("#currency", "JPY");
  await by.press("Costs");
  expect(by.text("#all")).toBe("¥31");
  await by.press("People");
  by.type("#currency", "EUR");
  await by.press("Costs");
  expect(by.text("#costs .sum")).toBe("€20.25|€10.50");
  expect(by.text("#costs")).toContain("Ana €4.35, Ben €6.15");
  // Changed while it was in yen: that is what it is from then on.
  await by.press("People");
  by.type("#currency", "JPY");
  await by.press("Costs");
  await by.press("Change Fuel");
  by.type("#amount", "24");
  await by.send("#form");
  await by.press("People");
  by.type("#currency", "USD");
  await by.press("Costs");
  expect(by.text("#costs .sum")).toBe("$24|$10.50");
}, trip([{ id: "1", what: "Lunch", amount: 1050, by: "a", for: ["a", "b"], own: { a: 435, b: 615 }, date: "2026-05-01" }, { id: "2", what: "Fuel", amount: 2025, by: "a", for: ["a", "b", "c"], date: "2026-05-01" }])));

it("a cost that is typed stays while somebody is added", () => use(split, async (by) => {
  by.type("#what", "Dinner");
  by.type("#amount", "90");
  await by.press("People");
  by.type("#person", "Dev");
  await by.send("#add-person");
  await by.press("Costs");
  expect([by.every("#what")[0]?.value, by.every("#amount")[0]?.value]).toEqual(["Dinner", "90"]);
  await by.send("#form");
  expect(by.text("#costs .cost")).toContain("Ana paid, for everyone");
  expect(by.text("#scale .sum")).toBe("gets $67.50|owes $22.50|owes $22.50|owes $22.50");
}, trip([])));

it("left open overnight, a cost of the morning is of the new day", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 22, 0) });
  await use(split, async (by) => {
    vi.setSystemTime(new Date(2027, 0, 1, 9, 0));
    by.tell(by.win.document as unknown as HTMLElement, "visibilitychange");
    await drawn();
    expect(by.text("#costs .day")).toBe("Yesterday");
    by.type("#what", "Breakfast");
    by.type("#amount", "12");
    await by.send("#form");
    expect(by.text("#costs .day")).toBe("Today|Yesterday");
  }, trip([{ id: "1", what: "Lunch", amount: 1050, by: "a", for: ["a", "b"], date: "2026-12-31" }]));
});
