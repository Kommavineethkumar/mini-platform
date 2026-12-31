// @vitest-environment happy-dom
// Incidents that were over before somebody said so, and two that went on at the same time.
import { describe, expect, it } from "vitest";
import incident from "../src/core/ready/pages/incident";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

const one = { level: "Slow or odd", start: `${day(-2)}T09:00`, state: "Looking into it" };

it("is over once somebody writes since when, and keeps that time", () => use(incident, async (by) => {
  const id = by.kept.incidents?.add({ ...one, title: "Slow tills" }).id as string;
  await drawn(); await by.open("incidents", id);
  await by.press("Change");
  await by.fill({ end: `${day(-2)}T11:00` });
  expect(by.kept.incidents?.get(id)).toMatchObject({ state: "Over", end: `${day(-2)}T11:00` });
  expect(by.text("#facts")).toContain("2 h");
  // Going on again, it has no end any more.
  await by.press("Looking into it");
  expect(by.kept.incidents?.get(id)).toMatchObject({ state: "Looking into it", end: null });
}), 30_000);

it("counts the days since the one that ended last, not the one that began last", () => use(incident, async (by) => {
  by.kept.incidents?.add({ ...one, title: "Long one", state: "Over", start: `${day(-9)}T09:00`, end: `${day(-1)}T00:00` });
  by.kept.incidents?.add({ ...one, title: "Short one", state: "Over", start: `${day(-6)}T09:00`, end: `${day(-6)}T10:00` });
  await drawn();
  expect(by.text("#calm-since")).toContain("Long one");
  await by.press("Past");
  expect(by.text("#sums")).toContain("1 daysince the last one");
}), 30_000);

it("says the day with the time in what is copied, once it lasts past midnight", () => use(incident, async (by) => {
  const id = by.kept.incidents?.add({ ...one, title: "Night", state: "Over", start: `${day(-20)}T23:00`, end: `${day(-19)}T02:10` }).id as string;
  by.kept.updates?.add({ incident: id, at: `${day(-20)}T23:20`, text: "Looking" });
  by.kept.updates?.add({ incident: id, at: `${day(-19)}T01:05`, text: "Found it" });
  await drawn(); await by.open("incidents", id);
  const said = new Date(`${day(-19)}T12:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const text = () => (by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value;
  await by.press("Copy for customers");
  expect(text()).toContain(`It was over ${said} at 2:10`);
  await by.press("Close");
  await by.press("Copy everything");
  expect(text()).toMatch(/\n11:20\sPM Looking/);
  expect(text()).toContain(`\n${said}, 1:05`);
}), 30_000);

describe("Incidents that ended on the Board", () => {
  it("keeps how long it took when what was learned is written down days later", { timeout: 60_000 }, async () => {
    const began = new Date(Date.now() - 5 * 86_400_000), ended = +began + 45 * 60_000;
    const at = `${began.toLocaleDateString("sv")}T${began.toLocaleTimeString("sv").slice(0, 5)}`;
    await use(incident, async (by) => {
      await by.open("incidents", "i9");
      expect(by.text("#facts")).toMatch(/It took4[45] min/);
      await by.press("Write it down");
      await by.fill({ well: "Two people were on it at once." });
      expect(by.text("#facts")).toMatch(/It took4[45] min/);
    }, { "tb:incidents:i9": { id: "i9", createdAt: +began, updatedAt: ended, title: "The printer is off", level: "Slow or odd", start: at, state: "Over", end: null } });
  });
});
