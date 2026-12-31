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

it("keeps the shifts of somebody who is removed, to give to somebody else, with Undo", () => at("2026-12-31T08:00", async (by) => {
  const ana = by.kept.people!.add({ name: "Ana Costa" });
  by.kept.shifts!.add({ shift: "Open the shop", person: ana.id, starts: "2027-01-02T09:00", hours: 4 });
  const windows: ShadowRoot[] = [], page = (by.win as unknown as { Element: typeof Element }).Element.prototype, attach = page.attachShadow;
  page.attachShadow = function (how) { const made = attach.call(this, how); windows.push(made); return made; };
  await by.press("People");
  await by.open("Ana Costa");
  await by.press("Edit");
  await by.press("Remove");
  // Mini says first that the shift stays, in a window of its own.
  const asked = windows.map((w) => w.querySelector("dialog[open]")).find(Boolean) as HTMLElement;
  expect(asked.textContent).toMatch(/1 shift.*Stay/);
  [...asked.querySelectorAll("button")].find((b) => b.textContent === "Remove")?.click();
  await drawn();
  expect(by.kept.people!.all().filter((p) => !p.demo)).toHaveLength(0);
  await by.press("Needs somebody");
  expect(by.rows().join()).toContain("Open the shop");
  await by.press("Undo");
  expect(by.kept.shifts!.all().find((s) => s.shift === "Open the shop")?.person).toBe(ana.id);
}));
