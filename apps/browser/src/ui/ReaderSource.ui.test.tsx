// Reader mode keeps the source: the right-click menu on selected words, and the two steps under a table. A private tab offers the
// copies only.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS } from "../core/types";
import type { Article } from "../core/reader";

const copyPassage = vi.fn(async () => true), share = vi.fn(async () => {}), copyAndToast = vi.fn(async () => true), askTeamPassage = vi.fn(async () => {});
const team = signal(false);
const toasts: string[] = [], rich: { text: string; html: string }[] = [], opened: { app: string; view: string; params: Record<string, unknown> }[] = [];
vi.mock("../copyPassage", () => ({ copyPassage }));
vi.mock("../integrations", () => ({ capturePageActionSource: (tabId: string) => ({ tabId }), isCurrentPageActionSource: () => true, pageActionChanged: "changed", sharePageAction: share }));
vi.mock("../tabActions", () => ({ copyAndToast }));
vi.mock("../state", () => ({ settings: signal({ ...DEFAULT_SETTINGS }), activeTab: signal(null), tabs: signal({ tabs: [{ id: "t" }] }) }));
vi.mock("../teamPages", () => ({ canAskTeamPage: (t?: { id: string }) => team.value && t?.id === "t" }));
vi.mock("../teamPassages", () => ({ POINT_OUT_LABEL: "Point this out to the team…", askTeamPassage }));
vi.mock("../readingNote", () => ({ useAddTo: () => ({ note: null, table: null }), addToNote: vi.fn() })); // the note beside a page has its own test
vi.mock("../live", () => ({ quietToast: (t: string) => toasts.push(t) }));
vi.mock("../clipboardRich", () => ({ copyRich: async (r: { text: string; html: string }) => { rich.push(r); return true; } }));
vi.mock("../mini", () => ({ mini: { kv: {}, app: { id: "dev.mini.browser" }, context: { workspace: "w1" }, on: () => () => {}, ui: { openView: (o: (typeof opened)[number]) => { opened.push(o); } } } }));
vi.mock("./common", () => ({ Popup: ({ children }: { children: preact.ComponentChildren }) => h("div", { class: "popup" }, children) }));
const { ReaderSelectionMenu } = await import("./ReaderSelectionMenu");
const { ReaderView, DEFAULT_READER } = await import("./Reader");

const url = "https://shop.example/plans?id=2&token=t";
const table = { t: "table" as const, text: "", rows: [["Plan", "Price"], ["Pro", "$20"], ["Free", "$0"]], head: true };
const article: Article & { url: string } = { url, title: "Plans", byline: "", siteName: "", text: "", words: 3, minutes: 1, blocks: [{ t: "p", text: "Pick the plan that fits." }, table] };
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); vi.clearAllMocks(); toasts.length = rich.length = opened.length = 0; });
afterEach(() => { act(() => render(null, root)); root.remove(); document.getSelection()?.removeAllRanges(); });
const show = (isPrivate = false, a = article) => act(async () => {
  render(h("div", {}, h(ReaderView, { article: a, prefs: DEFAULT_READER, tab: { id: "t", url, private: isPrivate } }), h(ReaderSelectionMenu, { tabId: "t", isPrivate })), root);
});
const labels = (within = ".popup") => [...root.querySelectorAll(`${within} button`)].map((b) => b.textContent?.trim());
const press = (name: string) => act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)?.click(); });
const rightClick = async (at: string) => {
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 40 });
  await act(async () => { root.querySelector(at)?.dispatchEvent(e); });
  return e;
};

it("offers the selection's steps on a right-click with words selected, and leaves the usual menu otherwise", async () => {
  await show();
  expect((await rightClick('[data-b="0"]')).defaultPrevented).toBe(false);
  document.getSelection()?.selectAllChildren(root.querySelector('[data-b="0"]') as Element);
  expect((await rightClick('[data-b="0"]')).defaultPrevented).toBe(true);
  expect(labels()).toEqual(["Copy", "Copy with source", "Copy link to this passage", "Ask the agent about the selection", "Save selection to Notes", "Send to…"]);
  await press("Copy link to this passage");
  expect(copyPassage).toHaveBeenCalledExactlyOnceWith("t", "link", "Pick the plan that fits.", { tabId: "t" });
  expect(root.querySelector(".popup")).toBeNull();
  await rightClick('[data-b="0"]');
  await press("Save selection to Notes");
  expect(share).toHaveBeenCalledExactlyOnceWith("t", "noteSelection", "Pick the plan that fits.", { tabId: "t" });
});

it("points selected words out to the team where there is one, and never from a private tab", async () => {
  team.value = true;
  await show();
  document.getSelection()?.selectAllChildren(root.querySelector('[data-b="0"]') as Element);
  await rightClick('[data-b="0"]');
  await press("Point this out to the team…");
  expect(askTeamPassage).toHaveBeenCalledExactlyOnceWith("t", "Pick the plan that fits.", { tabId: "t" });
  act(() => render(null, root));
  await show(true);
  document.getSelection()?.selectAllChildren(root.querySelector('[data-b="0"]') as Element);
  await rightClick('[data-b="0"]');
  expect(labels()).toEqual(["Copy", "Copy with source", "Copy link to this passage"]);
  team.value = false;
});

it("on a private tab offers the copies only, and no table is saved to Notes", async () => {
  await show(true);
  expect(labels(".reader-table-acts")).toEqual(["Copy table"]);
  document.getSelection()?.selectAllChildren(root.querySelector('[data-b="0"]') as Element);
  await rightClick('[data-b="0"]');
  expect(labels()).toEqual(["Copy", "Copy with source", "Copy link to this passage"]);
});

it("copies a table's cells, and saves it to Notes as a table with its page", async () => {
  await show();
  await press("Copy table");
  expect(rich[0]).toEqual({ text: "Plan\tPrice\nPro\t$20\nFree\t$0", html: expect.stringContaining("<th>Plan</th>") });
  expect(toasts).toEqual(["Table copied, 3 rows"]);
  await press("Save table to Notes");
  expect(opened).toEqual([{ app: "dev.mini.notes", view: "capture", slot: "pane", params: {
    capture: { url: "https://shop.example/plans?id=2", title: "Plans", selection: "| Plan | Price |\n| --- | --- |\n| Pro | $20 |\n| Free | $0 |", quoted: true, kind: "clip", app: "Browser", prefer: "clip" },
    kinFrom: "t", kinPage: "https://shop.example/plans",
  } }]);
});

it("says how many rows of a very long table did not fit in Notes", async () => {
  const rows = [["Name", "Text"], ...Array.from({ length: 150 }, (_, i) => [`Row ${i}`, "x".repeat(300)])];
  await show(false, { ...article, blocks: [{ ...table, rows }] });
  await press("Save table to Notes");
  const kept = opened[0]?.params.capture as { selection: string } | undefined;
  expect(kept?.selection.length).toBeLessThanOrEqual(20_000);
  expect(toasts[0]).toMatch(/^Notes got the start of this table\. \d+ rows didn't fit\.$/);
});
