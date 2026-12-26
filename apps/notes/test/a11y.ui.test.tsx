// @vitest-environment happy-dom
// What a screen reader is given in Notes: where the page starts, the list as a list, and what is said about searching and saving.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = (id: string, title: string, over = {}) => ({ id, text: `${title}\nbody`, title, pinned: false, createdAt: 1, updatedAt: 10_000, ...over });
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => [] as unknown[]), create: vi.fn(),
  update: vi.fn(async (_id: string, _patch: { text?: string }) => ({}) as unknown),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const notes = [note("n_1", "Plan", { pinned: true }), note("n_2", "Groceries")];
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  apiMocks.list.mockResolvedValue(notes); apiMocks.trash.mockResolvedValue([]); apiMocks.search.mockResolvedValue([]);
  apiMocks.update.mockImplementation(async (id, patch) => ({ ...notes.find((n) => n.id === id), text: patch.text ?? "" }));
});
afterEach(() => { render(null, host); vi.useRealTimers(); });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const later = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await tick(); };
const type = async (at: string, text: string) => {
  const el = host.querySelector<HTMLTextAreaElement | HTMLInputElement>(at);
  if (!el) throw new Error(`no ${at}`);
  await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
/** Everything in a live region now. */
const live = () => [...host.querySelectorAll('[role="status"], [role="alert"], [aria-live]')].map((e) => e.textContent).filter(Boolean).join(" | ");

it("has a main landmark that starts with the page's heading, and lists the notes by section", async () => {
  await mount();
  expect(host.querySelector("main")?.querySelector("h1, h2, h3")?.outerHTML).toContain(">Notes</h1>");
  const lists = [...host.querySelectorAll('main ul')];
  expect(lists.map((l) => [l.getAttribute("aria-label"), l.querySelectorAll(":scope > li > button").length])).toEqual([["Pinned", 1], ["Notes", 1]]);
  expect([...host.querySelectorAll(".list h2")].map((h) => h.textContent)).toEqual(["Pinned", "Notes"]);
});

it("says how many notes a search found, once, after the typing stops", async () => {
  await mount();
  apiMocks.search.mockResolvedValue([{ ...notes[0], snippet: "body" }]);
  await type(".list-head input", "pl");
  await later(200);
  await type(".list-head input", "plan");
  await later(200);
  expect(live()).not.toContain("matching");
  await later(700);
  expect(live()).toContain("1 matching note");
  apiMocks.search.mockResolvedValue([]);
  await type(".list-head input", "zebra");
  await later(200); await later(700);
  expect(live()).toContain("No matching notes");
});

it("does not read the word count while someone types, says the first save, and always says a failure", async () => {
  await mount();
  await type("textarea", "Plan\nbody one two three");
  await later(150);
  expect(host.querySelector(".foot")?.textContent).toContain("words");
  expect(live()).toBe("");
  const save = async () => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); }); await tick(); };
  await save();
  expect(live()).toBe("Saved");
  apiMocks.update.mockRejectedValueOnce(new Error("disk offline"));
  await type("textarea", "Plan\nmore");
  await save();
  expect(live()).toContain("Not saved: disk offline");
});

it("Retry beside a failed save hands the keyboard to the note's text", async () => {
  await mount();
  apiMocks.update.mockRejectedValueOnce(new Error("disk offline"));
  await type("textarea", "Plan\nmore");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); }); await tick();
  const retry = [...host.querySelectorAll<HTMLElement>(".foot button")].find((b) => b.textContent === "Retry");
  if (!retry) throw new Error("no Retry");
  retry.focus();
  await act(async () => { retry.click(); }); await tick();
  expect(retry.isConnected).toBe(false);
  expect(document.activeElement).toBe(host.querySelector("textarea"));
});
