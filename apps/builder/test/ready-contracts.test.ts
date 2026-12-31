// @vitest-environment happy-dom
// Suppliers and contracts over the years: a contract that is kept goes on to its next date, also in an app that was closed on the day.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { newsOf } from "../src/core/ready/renew";
import { type By, day, desk } from "./readyDesk";

const said = (date: string) => new Date(`${date}T12:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(date.slice(0, 4) === day(0).slice(0, 4) ? {} : { year: "numeric" }) });
/** The same day in a year. */
const yearOn = (date: string, n = 1) => `${Number(date.slice(0, 4)) + n}${date.slice(4)}`;
const kept = (by: By, contract: string, renewsOn: string, plan: string, daysOfNotice = 30) => by.kept.contracts?.add({ contract, supplier: "u1", yearlyCost: 100, renewsOn, daysOfNotice, plan });

it("a contract that was kept goes on a year after its day, and one that nobody decided on does not", () => desk("contracts", async (by) => {
  kept(by, "Coffee machine", day(-10), "Keep");
  kept(by, "Alarm", day(-10), "Not decided");
  kept(by, "Window cleaning", day(-10), "Cancel");
  kept(by, "Lift", yearOn(day(-10), -2), "Keep");
  await by.press("Contracts");
  const row = (name: string) => by.rows().find((x) => x.includes(name));
  for (const name of ["Coffee machine", "Lift"]) {
    expect(row(name)).toContain(`renews ${said(yearOn(day(-10)))}`);
    expect(row(name)).not.toContain("Date has passed");
  }
  expect(row("Alarm")).toContain("Date has passed");
  expect(row("Window cleaning")).toContain(`ended ${said(day(-10))}`);
  // It ended as it should, so nothing about it is a warning.
  expect(row("Window cleaning")).not.toContain("Date has passed");
  // Keep, pressed once the day went by, moves it on too.
  await by.open("Alarm");
  await by.pick("Plan", "Keep");
  expect(by.text("#record-figures")).toContain(said(yearOn(day(-10))));
}));

it("is to decide again when the last day to cancel comes near, and is kept for one more year with a press", () => desk("contracts", async (by) => {
  // Kept a year ago for a day that comes again in 50 days.
  const next = day(50), last = yearOn(next, -1), id = kept(by, "Coffee machine", last, "Keep")?.id ?? "";
  await by.press("To decide");
  expect(by.rows().find((x) => x.includes("Coffee machine"))).toContain("Not decided");
  await by.open("Coffee machine");
  await by.press("Keep it another year");
  expect(by.kept.contracts?.get(id)).toMatchObject({ plan: "Keep", renewsOn: next });
  expect(by.text("#record")).not.toContain("Keep it another year");
  await by.press("To decide");
  expect(by.rows().join()).not.toContain("Coffee machine");
}));

it("a contract that is cancelled after a kept year ends on the next day, not on the one that went by", () => desk("contracts", async (by) => {
  const next = day(50), id = kept(by, "Coffee machine", yearOn(next, -1), "Keep")?.id ?? "";
  await by.press("Contracts");
  await by.open("Coffee machine");
  await by.pick("Plan", "Cancel");
  expect(by.kept.contracts?.get(id)).toMatchObject({ plan: "Cancel", renewsOn: next });
  // A date that the person gave in the form counts.
  await by.press("Edit");
  await by.fill({ plan: "Keep", renewsOn: day(70) });
  expect(by.kept.contracts?.get(id)).toMatchObject({ plan: "Keep", renewsOn: day(70) });
}));

it("reminds of the next last day to cancel as soon as a contract is kept, and of none that is cancelled", () => desk("contracts", async (by) => {
  const ahead = day(40);
  kept(by, "Coffee machine", ahead, "Keep");
  kept(by, "Alarm", ahead, "Not decided");
  kept(by, "Window cleaning", ahead, "Cancel");
  kept(by, "Lift", yearOn(ahead, -1), "Keep");
  await by.press("Contracts");
  const less = (date: string, n: number) => { const d = new Date(`${date}T09:00`); d.setDate(d.getDate() - n); return +d; };
  const told = by.saved("reminders") as { text: string; at: number }[], of = (name: string) => told.filter((x) => x.text.includes(name)).map((x) => x.at);
  // Nobody may open the app again before that day comes.
  expect(of("Coffee machine")).toEqual([less(yearOn(ahead), 37)]);
  expect(of("Alarm")).toEqual([less(ahead, 37)]);
  expect(of("Lift")).toEqual([less(ahead, 37)]);
  expect(of("Window cleaning")).toEqual([]);
}));

it("whoever has the app is told what is new in it", async () => {
  const { html } = await makeReady("contracts");
  expect(newsOf(html.replaceAll("renewsOn(r) {", "later(r) {"), html).comes).toEqual(["A contract you keep goes on to its next year by itself"]);
});

it("what a supplier costs a year leaves out a contract that is cancelled, as the line at the top does", () => desk("contracts", async (by) => {
  const add = (contract: string, yearlyCost: number, plan: string) => by.kept.contracts?.add({ contract, supplier: by.kept.suppliers?.all().find((s) => s.name === "New Power")?.id, yearlyCost, renewsOn: day(60), daysOfNotice: 30, plan });
  by.kept.suppliers?.add({ name: "New Power" });
  add("Shop", 800, "Keep");
  add("Old shop", 500, "Cancel");
  await by.press("Suppliers");
  expect(by.rows().find((x) => x.includes("New Power"))).toContain("$800 a year");
}));
