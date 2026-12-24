// @vitest-environment happy-dom
// A search that finds nothing leads on: past a filter that hides matches, to a spelling that finds one, or to a new note.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const NOTES = [
  { id: "n_1", text: "Lentil soup\nOnions and stock #food", title: "Lentil soup", pinned: false, createdAt: 1, updatedAt: 10 },
  { id: "n_2", text: "Budget\n- [ ] Ask Sam #work", title: "Budget", pinned: false, createdAt: 1, updatedAt: 9 },
];
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async (_q: string) => [] as unknown[]), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`no ${what}`); return v; };
const field = () => must(host.querySelector<HTMLInputElement>(".list-head input"), "search");
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const later = async (ms = 300) => { for (let i = 0; i < 3; i++) await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const press = async (name: string) => { await act(async () => { must(button(name), name).click(); }); await later(); };
const look = async (words: string) => { await act(async () => { field().value = words; field().dispatchEvent(new Event("input", { bubbles: true })); }); await later(); };
const titles = () => [...host.querySelectorAll(".item .title")].map((t) => t.textContent);
const empty = () => host.querySelector(".list .mini-empty")?.textContent ?? "";

beforeEach(async () => {
  vi.useFakeTimers();
  apiMocks.list.mockResolvedValue(NOTES);
  apiMocks.search.mockImplementation(async (q: string) => NOTES.filter((n) => q.toLowerCase().split(" ").every((w) => n.text.toLowerCase().includes(w))));
  apiMocks.create.mockImplementation(async (text: string) => ({ id: "n_3", note: { id: "n_3", text, title: text.trim(), pinned: false, createdAt: 2, updatedAt: 20 } }));
  await act(async () => { render(<App />, host); await vi.advanceTimersByTimeAsync(50); });
});
afterEach(() => { render(null, host); vi.useRealTimers(); vi.clearAllMocks(); });

it("offers the word as the notes have it, and a press looks for that", async () => {
  await look("lentl");
  expect(empty()).toContain("Nothing in your notes has “lentl”.");
  await press("lentil");
  expect(field().value).toBe("lentil");
  expect(titles()).toEqual(["Lentil soup"]);
  expect(document.activeElement).toBe(field());
});

it("says that a filter is in the way, never that no note has the words, and looks in all of them", async () => {
  await press("With to-dos1");
  // Pressed, the chip has the one tick every pressed chip has.
  expect(must(button("With to-dos1"), "chip").querySelectorAll("svg")).toHaveLength(1);
  await look("onions");
  expect(empty()).toContain("No note with open to-dos has “onions”.");
  expect(button("New note “onions”")).toBeUndefined();
  await press("Search all notes");
  expect(titles()).toEqual(["Lentil soup"]);
  expect(field().value).toBe("onions");
});

it("starts a note named by the search, ready to write under its title", async () => {
  await look("cabin wifi");
  await press("New note “cabin wifi”");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("cabin wifi\n", false, "local:ws_1");
  expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("cabin wifi\n");
});

it("clears the search with its button or Escape, and stays in the box", async () => {
  await look("budget");
  expect(titles()).toEqual(["Budget"]);
  await press("Clear search");
  expect(field().value).toBe("");
  expect(titles()).toHaveLength(2);
  await look("budget");
  await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(field().value).toBe("");
  expect(document.activeElement).toBe(field());
});
