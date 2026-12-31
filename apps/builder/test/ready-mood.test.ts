// @vitest-environment happy-dom
// Mood calendar: tags that are renamed or removed and taken back, and days of another year.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import mood from "../src/core/ready/pages/mood";
import { use } from "./readyHands";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 16, 0) }); });
afterEach(() => { vi.useRealTimers(); });

it("Undo of a removed and a renamed tag keeps the tag that was added since", { timeout: 60_000 }, () => use(mood, async (by) => {
  const on = () => by.every("#tags button[aria-pressed=true]").map((b) => b.textContent).sort();
  await by.press(by.every("#edit-tags")[0]?.textContent?.trim() ?? "");
  by.type('[aria-label="Name of the tag Work"]', "Office");
  await by.press("Remove the tag Rest");
  await by.send("#tag-editor-form");
  expect(on()).toEqual(["Office"]);
  by.type("#tag-text", "Concert");
  await by.send("#tag-form");
  await by.press("Home");
  expect(on()).toEqual(["Concert", "Home", "Office"]);
  await by.press("Undo");
  expect(on()).toEqual(["Concert", "Home", "Rest", "Work"]);
  // The new tag can be chosen on other days still.
  expect(by.every("#tags button").map((b) => b.textContent)).toEqual(["Work", "Home", "Friends", "Outside", "Rest", "Concert"]);
}, { "app:days": { "2026-12-31": { mood: 3, note: "", tags: ["Work", "Rest"] } } }));

it("what was written on the same day of two years says which year it was", { timeout: 60_000 }, () => use(mood, async (by) => {
  by.type("#range", "all");
  expect(by.every("#said small").map((x) => x.textContent?.includes("2025"))).toEqual([false, true]);
  expect(by.every("#said button")[1]?.getAttribute("aria-label")).toContain("2025");
}, { "app:view": "counts", "app:days": { "2026-12-24": { mood: 3, note: "At home", tags: [] }, "2025-12-24": { mood: 1, note: "Ill", tags: [] } } }));

it("the squares go on to the new year in an app that stays open", { timeout: 60_000 }, () => use(mood, async (by) => {
  await by.press("Year");
  expect(by.text("#year-name")).toBe("2026");
  vi.setSystemTime(new Date(2027, 0, 1, 8, 0));
  by.win.document.dispatchEvent(new by.win.Event("visibilitychange"));
  await wait(20);
  expect(by.text("#year-name")).toBe("2027");
}));
