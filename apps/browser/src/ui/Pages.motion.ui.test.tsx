// History, Bookmarks and the tab strip: what the person removes, files or closes fades, and the rest moves into its place.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion, clearGhosts, markActed } from "@mini/kit";

const store = new Map<string, unknown>();
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: {}, audience: {}, call: vi.fn(), on: () => () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));
const S = await import("../state");
const P = await import("./Pages");

const { TabStrip } = await import("./TabStrip");

const proto = HTMLElement.prototype as unknown as { animate?: unknown };
let root: HTMLElement;
let moved: string[] = [];
/** Keys that start with one of these words. */
const of = (...words: string[]) => moved.filter((k) => words.some((w) => k.includes(w)));
beforeEach(() => {
  store.clear();
  moved = [];
  proto.animate = function (this: HTMLElement) { moved.push(this.hasAttribute("data-exit") ? "left" : this.dataset.flipKey ?? `whole:${this.className}`); return { cancel() {}, finish() {} }; };
  // Layout stand-in: every row is a line of 20 px, in document order.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const y = [...document.querySelectorAll("[data-flip-key], .br-tabs-row > .ib")].indexOf(this) * 20 + 20;
    return { left: 0, top: y, right: 100, bottom: y + 20, width: 100, height: 20, x: 0, y, toJSON: () => ({}) } as DOMRect;
  });
  applyMotion("full");
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  render(null, root); clearGhosts(); root.remove(); delete proto.animate; vi.restoreAllMocks();
  S.history.value = []; S.bookmarks.value = { folders: [], items: [] }; S.tabs.value = { ...S.tabs.value, tabs: [], groups: [], activeId: null };
});
const press = (el: HTMLElement | null | undefined) => act(async () => { el?.click(); await new Promise((done) => setTimeout(done, 20)); });
const named = (name: string) => root.querySelector<HTMLElement>(`button[aria-label="${name}"]`);
const words = (text: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.startsWith(text));

it("closes History up after one page is removed, and opens Clear cookies and site data in place", async () => {
  const now = Date.now();
  const rows = ["one", "two", "three"].map((title, i) => ({ url: `https://${title}.fixture.invalid/`, title, visitedAt: now + i, by: "you" as const }));
  store.set("browser.history", rows);
  S.history.value = rows;
  await act(async () => { render(<P.HistoryPage onOpen={() => {}} />, root); await new Promise((done) => setTimeout(done, 20)); });
  expect(moved).toEqual([]);
  await press(named("Remove two from history"));
  expect(moved).toContain("left");
  expect(of("one.fixture").length).toBeGreaterThan(0);
  moved = [];
  await press(words("Clear cookies and site data"));
  expect(moved).toContain("whole:clear-data");
});

it("moves the bookmarks around one that is removed, and settles another folder's list whole", async () => {
  const items = ["One", "Two", "Three"].map((title, i) => ({ id: title, url: `https://${title.toLowerCase()}.fixture.invalid/`, title, folder: i ? "work" : null, addedAt: i + 1 }));
  const state = { folders: [{ id: "work", name: "Work" }, { id: "home", name: "Home" }], items };
  store.set("browser.bookmarks", state);
  S.bookmarks.value = state;
  await act(async () => { render(<P.BookmarksPage onOpen={() => {}} />, root); });
  await press(named("Remove bookmark One"));
  // The line with its Undo comes in where the first row stood.
  expect(moved).toEqual(expect.arrayContaining(["left", "said:removed"]));
  moved = [];
  await press(words("Work"));
  expect(of("whole:")).toHaveLength(1);
  moved = [];
  await press(named("Delete folder Work"));
  expect(moved).toEqual(expect.arrayContaining(["left", "home", "new"]));
});

it("closes the tab strip up after a tab is closed", async () => {
  const tab = (id: string) => ({ id, url: `https://${id}.fixture.invalid/`, title: id, openedAt: 1, lastActive: 1, private: false, agent: false });
  const all = ["a", "b", "c"].map(tab);
  S.tabs.value = { ...S.tabs.value, tabs: all as unknown as typeof S.tabs.value.tabs, activeId: "a" };
  await act(async () => { render(<TabStrip />, root); });
  moved = [];
  markActed();
  await act(async () => { S.tabs.value = { ...S.tabs.value, tabs: [all[0], all[2]] as unknown as typeof S.tabs.value.tabs }; });
  expect(moved).toEqual(["left", "c", "whole:ib mini-ib"]);
  // On its way in, the next tab is not cut off by a strip that is already as narrow as the tabs that are left.
  const strip = root.querySelector<HTMLElement>(".br-strip");
  expect(strip?.style.marginInlineEnd).toBe("-192px");
  await vi.waitFor(() => expect(strip?.style.marginInlineEnd).toBe(""));
});
