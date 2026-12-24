// The line over a page that was away until it changed: why it is back, the changes one by one, and putting it away.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SnoozeBack } from "../core/snoozeChange";
import type { Tab } from "../core/types";

const dispatch = vi.fn(async () => undefined);
vi.mock("../state", () => ({ dispatch, tabs: { peek: () => ({ tabs: [] }), value: { tabs: [] } }, noteSnoozed: vi.fn() }));
vi.mock("../mini", () => ({ mini: { on: vi.fn(), cap: vi.fn(), ui: {} } }));
const { SnoozeBackBar } = await import("./SnoozeBack");
const { snoozeAsked } = await import("../snoozeRuns");

let root: HTMLDivElement;
const sent: string[] = [];
let onPage: string[] = [];
/** The page: answers the marks script as core/lookAgainMarks.ts does, for the passages that are on it. */
const run = vi.fn(async (script: string) => {
  sent.push(script);
  const texts = ["Buy tickets", "A second concert was added."].filter((t) => script.includes(JSON.stringify(t)));
  return texts.length ? { ok: true, found: texts.map((t) => onPage.includes(t)), index: 0, how: "highlight" } : { ok: true, found: [], index: 0, how: "none" };
});
const show = (back: SnoozeBack, over: Partial<Tab> = {}) => act(() => { render(h(SnoozeBackBar, { run, tab: { id: "a", url: "https://a.example/", title: "Hall", pinned: false, private: false, agent: false, lastActive: 0, snoozeBack: back, ...over } }), root); });
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === name);
const press = (name: string) => act(async () => { button(name)?.click(); await new Promise((r) => setTimeout(r)); });
beforeEach(() => { root = document.createElement("div"); document.body.append(root); sent.length = 0; onPage = ["Buy tickets", "A second concert was added."]; vi.clearAllMocks(); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const three: SnoozeBack = { why: "changed", at: 5, changes: [{ kind: "now", text: "Buy tickets", was: "Sold out" }, { kind: "gone", text: "Doors open at eight." }, { kind: "new", text: "A second concert was added." }] };

it("steps through the changes, marks those on the page and says those that went", async () => {
  await show(three);
  expect(root.textContent).toContain("3 things changed while this page was away.");
  await press("Show");
  expect(root.textContent).toContain("1 of 3 Now “Buy tickets”, was “Sold out”");
  expect(sent).toHaveLength(2);
  await press("Next");
  expect(root.textContent).toContain("2 of 3 Gone: “Doors open at eight.”");
  await press("Next");
  expect(root.textContent).toContain("3 of 3 New: “A second concert was added.”");
  await press("Next");
  expect(root.textContent).toContain("1 of 3");
});

it("says when a change is not on the page as it is now", async () => {
  onPage = [];
  await show({ ...three, changes: three.changes?.slice(0, 1) });
  expect(root.textContent).toContain("This page now says “Buy tickets”");
  await press("Show");
  expect(root.textContent).toContain("Not found on the page as it is now.");
  expect(button("Next")).toBeUndefined();
});

it("offers a time when Mini cannot wait for a change, and nothing to press when nothing changed", async () => {
  await show({ why: "restless", at: 5 });
  expect(root.textContent).toContain("This page is different every time it’s opened");
  await press("Snooze to a time");
  expect(snoozeAsked.value).toEqual({ tabId: "a" });
  act(() => render(null, root));
  await show({ why: "date", at: 5 });
  expect(root.textContent).toContain("Mini saw no change, so this page is back on the day you chose.");
  expect([...root.querySelectorAll("button")]).toHaveLength(1);
});

it("goes when it is put away, or when the tab goes to another page", async () => {
  await show(three);
  await press("Dismiss");
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "snoozeSeen", id: "a", what: "snoozeBack" });
  dispatch.mockClear();
  await show(three, { url: "https://a.example/other" });
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "snoozeSeen", id: "a", what: "snoozeBack" });
});

it("keeps the keyboard on the line when its one button is done", async () => {
  await show({ ...three, changes: three.changes?.slice(0, 1) });
  await act(async () => { button("Show")?.focus(); });
  await press("Show");
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  expect(button("Show")).toBeUndefined();
  expect(document.activeElement).toBe(button("Dismiss"));
});
