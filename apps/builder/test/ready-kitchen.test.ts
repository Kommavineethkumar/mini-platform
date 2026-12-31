// @vitest-environment happy-dom
// Kitchen timers: a dish that was not on after all, and two timers of one name.
import { describe, expect, it } from "vitest";
import kitchen from "../src/core/ready/pages/kitchen";
import { use } from "./readyHands";

const timers = (by: Parameters<Parameters<typeof use>[1]>[0]) => by.every("#rings .name").map((el) => el.value);

describe("Kitchen timers", () => {
  it("takes the timer of a dish along when the dish was not on yet", { timeout: 60_000 }, async () => {
    await use(kitchen, async (by) => {
      await by.press("Ready together");
      await by.press("Start Chicken now");
      await by.press("Chicken has not started");
      await by.press("Start Chicken now");
      await by.press("Timers");
      expect(timers(by)).toEqual(["Chicken"]);
      await by.press("Ready together");
      await by.press("Start Gravy now");
      await by.press("Undo");
      await by.press("Timers");
      expect(timers(by)).toEqual(["Chicken"]);
    });
  });
  it("never gives two timers one name", { timeout: 60_000 }, async () => {
    await use(kitchen, async (by) => {
      await by.press("Start Pasta, 10 min");
      await by.press("Start Pasta, 10 min");
      await by.press("Remove Pasta");
      await by.press("Start Pasta, 10 min");
      await by.press("Start Pasta, 10 min");
      expect(new Set(timers(by)).size).toBe(3);
    });
  });
});
