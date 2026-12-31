// @vitest-environment happy-dom
// Site diary: materials that somebody says are here in the form, and a site that is finished.
import { expect, it } from "vitest";
import sitelog from "../src/core/ready/pages/sitelog";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

const page = { ...sitelog, html: sitelog.html.replace("const PARTS =", "window.saved = (key) => load(key, null);\nconst PARTS =") };

it("material that comes a second time came on that day, and a finished site needs nothing tomorrow", () => use(page, async (by) => {
  const [yard, old] = [{ site: "Yard" }, { site: "Mill", done: true }].map((s) => by.kept.sites?.add(s).id as string);
  by.kept.needs?.add({ site: old, what: "Bricks", who: "Tom Reed", by: day(5), state: "Ordered" });
  // It was here once and went back.
  const id = by.kept.needs?.add({ site: yard, what: "Sand", who: "Tom Reed", by: day(5), state: "Ordered", came: day(-9) }).id as string;
  await drawn();
  const told = JSON.stringify((by.win as unknown as { saved(k: string): unknown }).saved("reminders"));
  expect(told).toContain("Sand is needed at Yard");
  expect(told).not.toContain("Bricks");
  await by.open("needs", id);
  await by.press("Change Sand");
  await by.fill({ state: "Arrived" });
  expect(by.kept.needs?.get(id)?.came).toBe(day(0));
}), 30_000);
