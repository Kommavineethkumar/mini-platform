// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { previewOf } from "../src/core";
import { WORKSPACE } from "../src/policy";

const SMALL = "Item,Cost,Due\npear,10,2026-03-09\nfig,9,2025-12-01\napple,100,2026-01-02\n";
const LONG = `Item,Cost\n${Array.from({ length: 400 }, (_, i) => `row ${i + 1},1`).join("\n")}\n`;
const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, workspace: "one", listeners: new Map<string, Set<(v: unknown) => void>>(), read: vi.fn(), toast: vi.fn(), texts: {} as Record<string, string>, oversize: false }));
vi.mock("../src/api", () => ({ explain: (e: Error) => e.message, api: {
  search: async () => ({ results: [{ path: "long.csv", kind: "file", size: 9, snippet: "row 390,1" }], truncated: false }),
  list: async (path: string) => ({ path, entries: Object.keys(h.texts).map((p) => ({ path: p, name: p, kind: "file", size: 9, mtime: 1, hidden: false, blocked: false })) }),
  read: async (path: string) => ({ path, preview: h.oversize ? { kind: "oversize", size: 3_000_000, summary: "At 2.9 MB, it is too large to show here." } : previewOf(path, h.texts[path]), revision: "r" }),
  recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
} }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return h.settings; }, get context() { return { workspace: h.workspace }; }, view: { params: {}, slot: "full-page" },
  on: (name: string, fn: (v: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); set.add(fn); h.listeners.set(name, set); return () => { set.delete(fn); }; },
  handle: () => () => {}, ui: { setTitle: () => {}, toast: h.toast, toastError: h.toast },
  fs: { watch: async () => () => {}, read: h.read },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const flip = (on: boolean) => act(async () => { h.settings = { labsTables: on }; for (const fn of h.listeners.get("settings") ?? []) fn(h.settings); });
let root: HTMLDivElement;
beforeEach(() => {
  h.settings = { labsTables: true }; h.workspace = "one"; h.texts = { "budget.csv": SMALL }; h.oversize = false; h.toast.mockClear();
  h.read.mockReset(); h.read.mockImplementation(async (path: string) => ({ data: btoa(h.texts[path.slice(WORKSPACE.length + 1)]), eof: true }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); h.listeners.clear(); });
const mount = async (until = ".tv table") => { await act(async () => { render(<App />, root); }); await vi.waitFor(() => expect(root.querySelector(until)).toBeTruthy()); };
const firsts = () => [...root.querySelectorAll(".tv-rows tr")].map((r) => r.querySelector("td")?.textContent);
const heading = (name: string) => [...root.querySelectorAll("th")].find((th) => th.textContent === name);
const pressHeading = (name: string) => act(async () => { heading(name)?.querySelector("button")?.click(); });
const type = (text: string) => act(async () => { const box = root.querySelector<HTMLInputElement>(".tv-find input"); if (box) { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); } });
const foot = (i: number) => root.querySelectorAll("tfoot td")[i]?.textContent;

it("is the plain table while it is off, reads nothing more, and follows the switch both ways", async () => {
  h.settings = {}; h.texts = { "long.csv": LONG };
  await mount(".csv-wrap table");
  expect(root.querySelector(".tv, .csv-wrap button, tfoot")).toBeNull();
  expect(root.querySelector("caption")?.textContent).toContain("first 250 rows");
  expect(h.read).not.toHaveBeenCalled();
  await flip(true);
  await vi.waitFor(() => expect(root.querySelector(".tv-count")?.textContent).toBe("400 rows"));
  await flip(false);
  expect(root.querySelector(".tv")).toBeNull();
  expect(root.querySelectorAll(".csv-wrap tr")).toHaveLength(250);
});

it("sorts by a heading up, down and back, and says so to a screen reader", async () => {
  await mount();
  expect(h.read).not.toHaveBeenCalled(); // a short file is already whole
  expect([...root.querySelectorAll("th")].map((th) => th.getAttribute("aria-sort"))).toEqual(["none", "none", "none"]);
  await pressHeading("Cost");
  expect(firsts()).toEqual(["fig", "pear", "apple"]);
  expect(heading("Cost")?.getAttribute("aria-sort")).toBe("ascending");
  await pressHeading("Cost");
  expect(firsts()).toEqual(["apple", "pear", "fig"]);
  expect(heading("Cost")?.getAttribute("aria-sort")).toBe("descending");
  await pressHeading("Cost");
  expect(firsts()).toEqual(["pear", "fig", "apple"]);
  await pressHeading("Due");
  expect(firsts()).toEqual(["fig", "apple", "pear"]);
});

it("filters, and adds up only what it shows", async () => {
  await mount();
  expect(foot(1)).toBe("Total119Average39.67Lowest9Highest100");
  expect(foot(0)).toBe("3 different");
  await type("P");
  expect(firsts()).toEqual(["pear", "apple"]);
  expect(root.querySelector(".tv-count")?.textContent).toBe("2 of 3 rows");
  expect(foot(1)).toBe("Total110Average55Lowest10Highest100");
  await type("nothing here");
  expect(firsts()).toEqual(["No row holds these words."]);
  expect(root.querySelector("tfoot")).toBeNull();
  await act(async () => { root.querySelector(".tv-find input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(firsts()).toHaveLength(3);
});

it("reads a long file whole, draws only the rows near the view, and copies all that is kept", async () => {
  h.texts = { "long.csv": LONG };
  await mount();
  expect(h.read).toHaveBeenCalledWith(`${WORKSPACE}/long.csv`, { encoding: "base64", offset: 0, length: 10 * 1024 * 1024 });
  expect(foot(1)).toContain("Total400");
  expect(root.querySelectorAll(".tv-rows tr").length).toBeLessThan(80);
  expect(root.querySelector(".tv table")?.getAttribute("aria-rowcount")).toBe("402");
  expect(root.querySelector(".tv-note")).toBeNull();
  const put: Record<string, string> = {};
  document.execCommand = () => {
    const e = new Event("copy", { cancelable: true });
    Object.assign(e, { clipboardData: { setData: (k: string, v: string) => { put[k] = v; } } });
    return document.dispatchEvent(e) || true;
  };
  await type("row 39");
  await act(async () => { root.querySelector<HTMLButtonElement>('[aria-label="Copy as table"]')?.click(); });
  expect(put["text/plain"].split("\n")).toHaveLength(15); // the names, rows 39, 139, 239 and 339, and rows 390 to 399
  expect(put["text/html"]).toContain("<td>row 39</td>");
  expect(h.toast).toHaveBeenCalledWith("Copied 14 rows.");
});

it("says plainly when the totals do not cover the whole file", async () => {
  h.texts = { "long.csv": LONG }; h.oversize = true;
  h.read.mockResolvedValueOnce({ data: btoa(LONG.slice(0, 200)), eof: false });
  await mount();
  const rows = root.querySelector(".tv-count")?.textContent;
  // The row the read stopped in is left out, since half a number is another number.
  expect(root.querySelector(".tv-note")?.textContent).toBe(`This file is long, so Files read its first ${rows}. The totals, the order and the filter cover only those.`);
});

it("keeps the first rows when the rest cannot be read, and tries again", async () => {
  h.texts = { "long.csv": LONG };
  h.read.mockRejectedValueOnce(new Error("Busy"));
  await mount();
  expect(root.querySelector(".tv-note")?.textContent).toContain("cover only its first 249 rows");
  await act(async () => { root.querySelector<HTMLButtonElement>(".tv-note button")?.click(); });
  await vi.waitFor(() => expect(root.querySelector(".tv-count")?.textContent).toBe("400 rows"));
  expect(root.querySelector(".tv-note")).toBeNull();
});

it("drops an answer that belongs to another workspace", async () => {
  h.texts = { "long.csv": LONG }; h.oversize = true;
  h.read.mockImplementationOnce(async () => { h.workspace = "two"; return { data: btoa("Secret,1\n"), eof: true }; });
  await mount(".error-note, .mini-empty-panel[data-kind='error'], .mini-empty-panel");
  await vi.waitFor(() => expect(root.textContent).toContain("The workspace changed. Pick the file again."));
  expect(root.textContent).not.toContain("Secret");
});

it("shows the names in a long table that Excel on Windows saved with their own letters", async () => {
  h.texts = { "long.csv": LONG };
  // btoa gives one byte to a letter, as Windows does.
  h.read.mockImplementation(async () => ({ data: btoa(LONG.replace("row 1,", "M\u00fcller,")), eof: true }));
  await mount();
  await vi.waitFor(() => expect(root.querySelector(".tv-count")?.textContent).toBe("400 rows"));
  expect(firsts()[0]).toBe("M\u00fcller");
});

it("finds words in the rows of a long table that are out of sight", async () => {
  h.texts = { "long.csv": LONG };
  await mount();
  const find = () => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true })); });
  await find();
  expect(document.activeElement).toBe(root.querySelector(".tv-find input"));
  expect(root.querySelector(".find-bar")).toBeNull();
  // Opened from a search by the words in it.
  const box = root.querySelector<HTMLInputElement>('input[aria-label="Filter and search workspace files"]');
  await act(async () => { if (box) { box.value = "row 390"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"]')?.textContent).toContain("row 390,1"));
  await act(async () => { root.querySelector<HTMLElement>('[role="option"][title="long.csv"]')?.click(); });
  await vi.waitFor(() => expect(root.querySelector(".tv-count")?.textContent).toBe("1 of 400 rows"));
  expect(firsts()).toEqual(["row 390"]);
});

it("says that Find looked only through the rows shown, where the rest of the file is not on the page", async () => {
  h.settings = {}; h.texts = { "long.csv": LONG };
  await mount(".csv-wrap table");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true })); });
  const bar = root.querySelector<HTMLInputElement>(".find-bar input");
  await act(async () => { if (bar) { bar.value = "row 390"; bar.dispatchEvent(new Event("input", { bubbles: true })); } });
  await vi.waitFor(() => expect(root.querySelector(".find-count")?.textContent).toBe("No matches in the rows shown"));
});
