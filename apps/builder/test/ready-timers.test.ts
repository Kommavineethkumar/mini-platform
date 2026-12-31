// @vitest-environment happy-dom
// Timers that stay right when the computer slept, the app was closed, or a press was a mistake.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import kitchen from "../src/core/ready/pages/kitchen";
import meeting from "../src/core/ready/pages/meeting";
import { use } from "./readyHands";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 16, 0) }); });
afterEach(() => { vi.useRealTimers(); });

it("Meeting timer: a meeting left running when the computer went to sleep does not go on, and cost, over night", { timeout: 60_000 }, () => use(meeting, async (by) => {
  await by.press("Start the meeting");
  vi.setSystemTime(new Date(2026, 11, 31, 16, 10));
  await wait(700);
  expect(by.text("#cost")).toMatch(/100/);
  // The computer sleeps with the app open, and wakes the next morning.
  vi.setSystemTime(new Date(2027, 0, 1, 9, 0));
  await wait(700);
  expect(by.text("#hold")).toBe("Carry on");
  expect(by.text("#cost")).toMatch(/\D100/);
  await by.press("Finish the meeting");
  expect(by.text("#sum-more")).toContain("took 10 min");
  const at = (h: number, m: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(2026, 11, 31, h, m));
  expect(by.text("#sum-when")).toContain(`${at(16, 0)} to ${at(16, 10)}`);
}, { "app:agendas": [{ id: "a", name: "Board", people: 6, rate: 100, items: [{ title: "All", min: 30 }] }], "app:chosen": "a" }));

it("Kitchen timers: Mini is told what will be ready, for when the app is closed, and not what was stopped or paused", { timeout: 60_000 }, () => use(kitchen, async (by) => {
  const list = () => ((by.saved("reminders") ?? []) as { at: number; text: string }[]).map((x) => [x.text, (x.at - Date.now()) / 60000]);
  expect(list()).toEqual([]);
  await by.press("10 min");
  await by.press("Start Tea, 4 min");
  expect(list()).toEqual([["Tea is ready", 4], ["10 min is ready", 10]]);
  await by.press("Pause: Tea");
  expect(list()).toEqual([["10 min is ready", 10]]);
  await by.press("Remove 10 min");
  expect(list()).toEqual([]);
  // A meal of one's own says when to start each dish, also over midnight.
  await by.press("Ready together");
  by.type("#eat", "00:30");
  expect(list()[0]).toEqual(["Time to start Roast potatoes", 8 * 60 - 20]);
}));

it("Kitchen timers: a dish started by mistake takes its timer along", { timeout: 60_000 }, () => use(kitchen, async (by) => {
  await by.press("Ready together");
  await by.press("Start Chicken now");
  await by.press("Chicken has not started");
  await by.press("Start Chicken now");
  await by.press("Timers");
  expect(by.every("#rings input").map((x) => x.value)).toEqual(["Chicken"]);
}));
