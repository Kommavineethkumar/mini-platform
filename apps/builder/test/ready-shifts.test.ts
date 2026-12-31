// @vitest-environment happy-dom
// Branch shifts and Helpers late in the day, and the hours they add up.
import { expect, it, vi } from "vitest";
import helpers from "../src/core/ready/pages/helpers";
import shifts from "../src/core/ready/pages/shifts";
import { drawn, use } from "./readyHands";

const at = async (now: string, ...of: Parameters<typeof use>) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
  try { await use(...of); } finally { vi.useRealTimers(); }
};

it("Branch shifts: quarters of an hour are added up as they are", () => at("2026-12-31T08:00", shifts, async (by) => {
  const b = by.kept.branches!.add({ name: "Centre" });
  for (const d of ["2026-12-30", "2026-12-31"]) by.kept.shifts!.add({ what: "Open", branch: b.id, who: "Ana Costa", starts: `${d}T07:30`, until: "13:45" });
  by.kept.shifts!.add({ what: "Night", branch: b.id, who: "Mira Olsen", starts: "2026-12-31T22:00", until: "06:15" });
  await drawn();
  expect(by.text("#sheet .hours")).toBe("12.5 h|8.25 h");
}));

it("Helpers: quarters of an hour are added up as they are, also past midnight", () => at("2027-01-01T09:00", helpers, async (by) => {
  const j = by.kept.jobs!.add({ what: "Clean up", at: "2026-12-31T22:00", until: "01:15", needed: 1 });
  by.kept.names!.add({ job: j.id, title: "Clean up", who: "Tom Reed", state: "Coming", since: "2026-12-30T10:00:00.000Z" });
  await drawn();
  await by.press("Who helped");
  expect(by.text("#thanks")).toContain("1 time \u00b7 3.25 hours");
}));

it("Branch shifts: hours nobody is planned for stay under Needs somebody when the shift before them is over", () => at("2026-12-31T15:00", shifts, async (by) => {
  const b = by.kept.branches!.add({ name: "Centre", opens: "07:30", closes: "20:00" });
  by.kept.shifts!.add({ what: "Open", branch: b.id, who: "Ana Costa", starts: "2026-12-31T07:30", until: "13:30" });
  await drawn();
  expect(by.text("#sheet .gap")).toMatch(/^Nobody 1:30/);
  await by.press("Needs somebody (1)");
  expect(by.text("#open")).toContain("Nobody is planned at Centre");
}));
