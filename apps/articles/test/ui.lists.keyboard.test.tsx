// @vitest-environment happy-dom
// Lists with a button beside every row, with the keyboard alone: one Tab stop, and the keyboard stays when a row goes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { all, key, press, root, settle, start, stop } from "./ui.setup";

beforeEach(() => { vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); });
afterEach(() => { stop(); vi.restoreAllMocks(); });

it("a saved page's Remove is a stop only with its own row, and removing one goes on to the next", async () => {
  await start({ params: { tab: "saved" } });
  await press("Saved");
  const rows = () => all(".rows [data-row]"), bins = () => all(".rows .row-end button[title=Remove]"), stops = () => all(".rows button").filter((b) => b.tabIndex === 0);
  expect(bins().length).toBeGreaterThan(2);
  // The row, its Remove and its menu.
  expect(stops()).toHaveLength(3);
  rows()[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(rows()[1]);
  expect(stops()).toEqual([rows()[1], bins()[1], bins()[1]?.nextElementSibling]);
  // From the button beside a row, Down goes on to the row under it.
  bins()[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(rows()[1]);
  const next = bins()[2];
  await press(bins()[1] as HTMLElement); await settle(20);
  expect(document.activeElement).toBe(next);
});

it("the words left out are one stop for Tab, with the arrows, Home and End between them", async () => {
  await start({ change: (s) => { s.words = ["cricket", "golf", "tennis", "polo"].map((text, i) => ({ id: `w${i}`, kind: "left" as const, text, addedAt: i })) as never; } });
  const { h, render } = await import("preact"), { act } = await import("preact/test-utils"), { WordsPage } = await import("../src/ui/WordsPage");
  const words = ["cricket", "golf", "tennis", "polo"].map((text, i) => ({ id: `w${i}`, kind: "left", text, caught: 0 }));
  const state = { words, sites: [], left: [], bySite: {} };
  await act(async () => render(h(WordsPage, { store: { state } as never, state: state as never }), root));
  const bins = () => all(".word button");
  expect(bins()).toHaveLength(4);
  expect(bins().filter((b) => b.tabIndex === 0)).toEqual([bins()[0]]);
  bins()[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(bins()[1]);
  await key("End");
  expect(document.activeElement).toBe(bins()[3]);
  expect(bins().filter((b) => b.tabIndex === 0)).toEqual([bins()[3]]);
  await key("Home");
  expect(document.activeElement).toBe(bins()[0]);
});
