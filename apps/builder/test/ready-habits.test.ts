// @vitest-environment happy-dom
// Habits over time: a break for an illness or a holiday, and a habit that is stopped and keeps its year.
import { expect, it, vi } from "vitest";
import { composePage } from "../src/core/ready/made";
import habits from "../src/core/ready/pages/habits";
import { newsOf } from "../src/core/ready/renew";
import { day } from "./readyDesk";
import { use } from "./readyHands";

const days = (...ns: number[]) => Object.fromEntries(ns.map((n) => [day(-n), 1]));
/** Habits as they are kept from before there were breaks. */
const kept = (days: object, more: object = {}, name = "Read") => ({ id: name, name, tone: 0, times: 7, days, ...more });
const said = (n: number) => new Date(`${day(n)}T12:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(day(n).slice(0, 4) === day(0).slice(0, 4) ? {} : { year: "numeric" }) });

it("a break in the days before does not end the days in a row, and Undo takes it back", () => use(habits, async (by) => {
  // Done yesterday, ill for three days, done on the four before.
  expect(by.text(".run")).toBe("");
  await by.press("Take a break");
  await by.type("#pause-from", day(-2));
  await by.type("#pause-to", day(-5));
  await by.send("#pause-form");
  expect(by.text("#pause-error")).toBe("The last day is before the first day.");
  await by.type("#pause-from", day(-4));
  await by.type("#pause-to", day(-2));
  await by.send("#pause-form");
  expect(by.text(".run")).toBe("5days in a row");
  await by.press("Year");
  expect(by.text(".facts")).toContain("5 days in a row nowLongest: 5 days");
  expect(by.win.document.querySelectorAll(".squares .rest")).toHaveLength(3);
  await by.press("Undo");
  expect(by.text(".facts")).toContain("1 day in a row nowLongest: 4 days");
}, { "app:habits": [kept(days(1, 5, 6, 7, 8))] }));

it("a break with no last day goes on until it is ended, and what is done in it counts", () => use(habits, async (by) => {
  expect(by.text("#headline")).toBe("1 to go today");
  await by.press("Take a break");
  await by.type("#pause-from", day(-3));
  await by.send("#pause-form");
  expect(by.text("#headline")).toBe("On a break today");
  expect(by.text("#pause-said")).toBe(`A break since ${said(-3)}. Your days in a row go on after it.`);
  expect(by.text(".run")).toBe("3days in a row");
  await by.press("End the break");
  expect(by.text("#headline")).toBe("1 to go today");
  expect(by.text(".run")).toBe("3days in a row");
  await by.press("ReadEvery day");
  expect(by.text(".run")).toBe("4days in a row");
  // Taken back in the form, with the others from before.
  await by.press("Take a break");
  await by.press(`Take back: A break from ${said(-3)} to ${said(-1)}`);
  expect(by.text(".run")).toBe("");
}, { "app:habits": [kept(days(2, 4, 5))] }));

it("a week with a break in it is passed over for a habit of some times a week", () => use(habits, async (by) => {
  await by.press("Year");
  expect(by.text(".facts")).toContain("2 weeks in a row nowLongest: 2 weeks");
}, (() => {
  // The Mondays of the week before last and of the one two before it; the week between was the holiday.
  const monday = (new Date().getDay() + 6) % 7, on = (weeks: number) => [monday + 7 * weeks, monday + 7 * weeks - 1];
  return { "app:habits": [kept(days(...on(1), ...on(3)), { times: 2 })], "app:breaks": [{ id: "b", from: day(-(monday + 14)), to: day(-(monday + 9)) }] };
})()));

it("a stopped habit leaves Today and keeps its year, and starts again", () => use(habits, async (by) => {
  await by.press("My habits");
  await by.press("Stop Swim");
  expect(by.text("#stopped")).toContain(`SwimStopped on ${said(0)}`);
  await by.press("Today");
  expect(by.text("#habits")).not.toContain("Swim");
  expect(by.text("#done")).toBe("0/1");
  // Yesterday it was one of them still.
  by.every("#week button")[5]?.click();
  expect(by.text("#done")).toBe("2/2");
  await by.press("Year");
  expect(by.text("#years")).toMatch(/Read.*Swim.*Stopped on .*3 times in all/);
  await by.press("My habits");
  await by.press("Start Swim again");
  expect(by.text("#edits")).toContain("Stop");
  await by.press("Today");
  expect(by.text("#habits")).toContain("Swim");
  await by.press("My habits");
  for (const name of ["Swim", "Read"]) await by.press(`Stop ${name}`);
  await by.press("Today");
  expect(by.text("#none")).toContain("What would you like to do more often?");
  expect(by.text("#headline")).toBe("Small things, done often");
}, { "app:habits": [kept(days(1, 2, 3), {}, "Swim"), kept(days(1, 2))] }));

it("whoever has the app is told what is new in it", () => {
  const { html } = composePage(habits), then = html.replace(/<button[^>]*id="pause"[^>]*>Take a break<\/button>/, "").replaceAll("live(h)", "true");
  expect(newsOf(then, html).comes).toEqual(expect.arrayContaining(["The “Take a break” button", "Stop a habit and keep its year"]));
});

it("a day of weeks ago can be ticked, also one of last year", { timeout: 60_000 }, async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 1, 9, 0) });
  try {
    await use(habits, async (by) => {
      expect(by.every("#later")).toHaveLength(0);
      await by.press("Week before");
      expect(by.text("#day-name")).toMatch(/25.*2026/);
      expect(by.every("#week button")).toHaveLength(7);
      by.every("#week button")[1]?.click(); // The 20th.
      await by.press("ReadEvery day");
      expect(by.text("#said")).toBe("Read is done. That is all of them");
      await by.press("Week after");
      by.every("#week button")[6]?.click();
      expect(by.text("#day-name")).toBe("Today");
      expect(by.every("#later")).toHaveLength(0);
      await by.press("Year");
      // The 19th to the 22nd: the missing day joined them.
      expect(by.text(".facts")).toContain("Longest: 4 days");
    }, { "app:habits": [{ id: "r", name: "Read", tone: 0, times: 7, days: { "2026-12-19": 1, "2026-12-21": 1, "2026-12-22": 1 } }] });
  } finally { vi.useRealTimers(); }
});
