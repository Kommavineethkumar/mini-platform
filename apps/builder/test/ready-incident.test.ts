// @vitest-environment happy-dom
// Incidents, on days that are not simple: one that goes over midnight, and two that lie in each other.
import { describe, expect, it } from "vitest";
import incident from "../src/core/ready/pages/incident";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

const words = (win: { document: { getElementById(id: string): unknown } }, id = "copy-text") => (win.document.getElementById(id) as HTMLTextAreaElement).value;

describe("Incidents", () => {
  it("says since when nothing is wrong by what was over last, not by what began last", { timeout: 60_000 }, async () => {
    await use(incident, async (by) => {
      const { incidents } = by.kept;
      incidents?.add({ title: "Mail comes late", level: "Slow or odd", start: `${day(-9)}T08:00`, end: `${day(-2)}T17:00`, state: "Over" });
      incidents?.add({ title: "Printer is off", level: "Slow or odd", start: `${day(-8)}T08:00`, end: `${day(-8)}T09:00`, state: "Over" });
      await drawn();
      expect(by.text("#calm-since")).toContain("Mail comes late");
      await by.press("Past");
      expect(by.text("#sums")).toMatch(/[12] days?since the last one/);
    });
  });
  it("gives the day too when what is copied goes over midnight", { timeout: 60_000 }, async () => {
    await use(incident, async (by) => {
      const { incidents, updates } = by.kept;
      const made = incidents?.add({ title: "The site is down", level: "Everything is down", start: `${day(-40)}T23:50`, end: `${day(-38)}T00:30`, state: "Over" }) as { id: string };
      updates?.add({ incident: made.id, at: `${day(-40)}T23:55`, text: "We look at it" });
      updates?.add({ incident: made.id, at: `${day(-39)}T07:00`, text: "The disk was full" });
      updates?.add({ incident: made.id, at: `${day(-39)}T08:00`, text: "It fills up again" });
      await by.open("incidents", made.id);
      const said = (n: number) => new Date(`${day(n)}T12:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
      await by.press("Copy everything");
      const lines = words(by.win).split("\n");
      expect(lines.find((l) => l.includes("We look at it"))).toContain(said(-40));
      expect(lines.find((l) => l.includes("The disk was full"))).toContain(said(-39));
      expect(lines.find((l) => l.includes("It fills up again"))).not.toContain(said(-39));
      await by.press("Close");
      await by.press("Copy for customers");
      expect(words(by.win)).toContain(said(-38));
    });
  });
});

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
