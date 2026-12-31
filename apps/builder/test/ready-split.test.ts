// @vitest-environment happy-dom
// Shared costs: what was typed stays the same through another currency, another person and a night.
import { expect, it } from "vitest";
import split from "../src/core/ready/pages/split";
import { use } from "./readyHands";

const people = ["Ana", "Ben", "Caro"].map((name, tone) => ({ id: name[0]?.toLowerCase(), name, tone }));
const trip = (costs: object[]) => ({ "app:groups": [{ id: "g", name: "Trip", cur: "USD", people, costs }], "app:group": "g" });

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
