// @vitest-environment happy-dom
// Shift rota as whoever fills the shifts uses it: a night that goes on past midnight, quarters of an hour, and somebody who leaves.
import { expect, it, vi } from "vitest";
import { desk } from "./readyDesk";
import { drawn } from "./readyHands";

const at = async (now: string, as: Parameters<typeof desk>[1]) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
  try { await desk("rota", as); } finally { vi.useRealTimers(); }
};

it("shows a night shift until it is over, also after midnight and into the new year", () => at("2027-01-01T02:00", async (by) => {
  const ana = by.kept.people!.add({ name: "Ana Costa" });
  by.kept.shifts!.add({ shift: "Night at the door", person: ana.id, starts: "2026-12-31T22:00", hours: 8 });
  by.kept.shifts!.add({ shift: "Evening", person: ana.id, starts: "2026-12-31T17:00", hours: 4 });
  await drawn();
  expect(by.text("header")).toContain("Today: Ana Costa");
  expect(by.rows().filter((r) => r.includes("Night at the door"))).toHaveLength(1);
  expect(by.rows().join()).not.toContain("Evening");
  expect(JSON.stringify(by.saved("widget"))).toContain("Night at the door");
}));

it("adds up quarters of an hour as they are", () => at("2026-12-31T08:00", async (by) => {
  const ana = by.kept.people!.add({ name: "Ana Costa" });
  by.kept.shifts!.add({ shift: "Desk", person: ana.id, starts: "2026-12-31T09:00", hours: 7.25 });
  await by.press("People");
  expect(by.rows().join()).toContain("7.25 hours");
  by.kept.shifts!.add({ shift: "Desk", person: ana.id, starts: "2027-01-01T09:00", hours: 7.5 });
  await drawn();
  expect(by.rows().join()).toContain("14.75 hours");
}));
