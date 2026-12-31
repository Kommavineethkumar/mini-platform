// @vitest-environment happy-dom
// Timers that stay right when the computer slept, the app was closed, or a press was a mistake.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import meeting from "../src/core/ready/pages/meeting";
import { use } from "./readyHands";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 16, 0) }); });
afterEach(() => { vi.useRealTimers(); });

it("Meeting timer: a meeting left running when the computer went to sleep does not go on, and cost, over night", () => use(meeting, async (by) => {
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
