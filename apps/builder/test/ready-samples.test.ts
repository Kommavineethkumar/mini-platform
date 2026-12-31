// @vitest-environment happy-dom
// Lab samples: one that broke, or was too little, before everything was measured.
import { expect, it } from "vitest";
import samples from "../src/core/ready/pages/samples";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

it("a sample that broke before it was measured can be thrown away, keeps its number and waits for nobody", () => use(samples, async (by) => {
  const id = by.kept.samples?.add({ code: "S-0042", what: "Water", came: day(-3), due: day(-1) }).id as string;
  by.kept.tests?.add({ name: "Lead", sample: id });
  await drawn();
  expect(by.text('[data-view="measure"]')).toBe("To measure (1)");
  await by.open("samples", id);
  await by.press("Thrown away");
  expect(by.text('[data-view="measure"]')).toBe("To measure");
  expect(by.text("#one-where")).toContain("Thrown away today");
  await by.press("Still here");
  expect(by.text('[data-view="measure"]')).toBe("To measure (1)");
}), 30_000);
