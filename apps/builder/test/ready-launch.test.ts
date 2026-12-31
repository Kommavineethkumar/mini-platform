// @vitest-environment happy-dom
// Launch check: what is missing can be put right, and a launch never begins with nothing to check.
import { describe, expect, it } from "vitest";
import launch from "../src/core/ready/pages/launch";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

describe("Launch check", () => {
  it("lets what is missing and its day be changed, without taking the word back first", { timeout: 60_000 }, async () => {
    await use(launch, async (by) => {
      await by.press("New launch");
      await by.fill({ name: "Shop", day: day(9) });
      const price = by.kept.areas?.all().find((a) => a.name === "Price and terms") as { id: string };
      await by.press("Not ready: Price and terms");
      by.type("#say-text", "The pirces");
      by.type("#say-due", day(2));
      await by.send("#say-form");
      await by.press("Change what is missing: Price and terms");
      expect(by.every("#say-text")[0]?.value).toBe("The pirces");
      expect(by.every("#say-due")[0]?.value).toBe(day(2));
      by.type("#say-text", "The prices");
      by.type("#say-due", day(4));
      await by.send("#say-form");
      expect(by.kept.areas?.get(price.id)).toMatchObject({ state: "Not ready", missing: "The prices", due: day(4) });
    });
  });
  it("starts with the usual areas when the one before has none left", { timeout: 60_000 }, async () => {
    await use(launch, async (by) => {
      by.kept.launches?.add({ name: "Empty one", day: day(3), decision: "Open" });
      await drawn();
      await by.press("New launch");
      expect(by.text("#editor-why")).not.toContain("Empty one");
      await by.fill({ name: "Shop" });
      expect(by.kept.areas?.all().filter((a) => !a.demo).length).toBe(7);
    });
  });
});
