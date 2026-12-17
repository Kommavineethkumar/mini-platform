import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as browser from "./mini";
import { boot, tabs } from "./state";
import { newTabInSplit, openTab } from "./tabActions";

beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
});
afterEach(() => vi.restoreAllMocks());

it("asks the shell for a fresh Browser pane beside, named so the shell offers Undo, and nothing else", () => {
  const open = vi.spyOn(browser, "openBrowserView").mockImplementation(() => {});
  newTabInSplit();
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith({ view: "main", slot: "pane", newInstance: true, undoName: "New tab" });
});

it("leaves the page in front, and the tab list, exactly as they were", async () => {
  vi.spyOn(browser, "openBrowserView").mockImplementation(() => {});
  const first = await openTab("https://one.example/");
  const before = tabs.value;
  newTabInSplit();
  expect(tabs.value).toBe(before);
  expect(tabs.value.activeId).toBe(first);
});

it("carries no page, address or tab to the new pane", () => {
  const open = vi.spyOn(browser, "openBrowserView").mockImplementation(() => {});
  newTabInSplit();
  const sent = open.mock.calls[0]![0] as Record<string, unknown>;
  expect(sent.params).toBeUndefined();
});
