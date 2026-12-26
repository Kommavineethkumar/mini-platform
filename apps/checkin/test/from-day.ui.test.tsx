// @vitest-environment happy-dom
// "Write a check-in" from the Dashboard's wrap-up on the real App: the list opens on the day, and nothing the person wrote is touched.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const NOW = new Date(2026, 11, 24, 17).getTime();
const mocks = vi.hoisted(() => ({ store: new Map<string, unknown>(), hand: new Set<(p: unknown) => void>(), first: null as unknown, reads: 0 }));
const kv = { get: async (k: string) => mocks.store.get(k) ?? null, set: async (k: string, v: unknown) => { mocks.store.set(k, v); }, delete: async (k: string) => { mocks.store.delete(k); } };
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, get kv() { return kv; }, on: () => () => {}, ui: { setTitle: vi.fn(), openView: vi.fn() },
  onViewParams: (fn: (p: unknown) => void) => { mocks.hand.add(fn); if (mocks.first) queueMicrotask(() => fn(mocks.first)); return () => mocks.hand.delete(fn); },
  cap: async (_c: string, op: string, a: { key: string; value?: unknown }) => { if (op === "get") return { value: mocks.store.get(a.key) }; if (op === "set") mocks.store.set(a.key, a.value); return {}; },
  call: async (action: string) => {
    if (action === "teamboard.tasks.list.v1") { mocks.reads++; return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [
      { id: "t1", title: "Fix the link", columnId: "done", column: "Done", updatedAt: NOW }, { id: "t2", title: "Book the room", columnId: "todo", column: "To do", due: "2026-12-25" }, { id: "t3", title: "Old work", columnId: "done", column: "Done", updatedAt: 1 }] }; }
    if (action === "notes.todos.ticked.v1") return { todos: [{ noteId: "n1", note: "Plan", text: "Water the plants" }] };
    throw new Error("not here");
  } } }));
import { App } from "../src/App";
import { draftKey } from "../src/keptDraft";
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.createElement("div"); document.body.append(host);
const ask = { fromDay: "2026-12-24", at: NOW };
const tick = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const open = async () => { vi.useFakeTimers({ toFake: ["Date"], now: NOW + 1000 }); await act(async () => { render(<App />, host); }); await tick(); };
const list = () => host.querySelector('[aria-label="Draft sources"]');
const ticked = () => [...(list()?.querySelectorAll("label") ?? [])].map((l) => `${l.querySelector("input")?.checked ? "x" : "-"} ${l.querySelector("input")?.closest("label")?.textContent}`);
const area = (label: string) => [...host.querySelectorAll("textarea")].find((t) => host.querySelector(`label[for="${t.id}"]`)?.textContent === label) as HTMLTextAreaElement;
afterEach(() => { render(null, host); mocks.store.clear(); mocks.hand.clear(); mocks.first = null; mocks.reads = 0; vi.useRealTimers(); });

it("opens the list with what was finished today picked, and writes nothing until Add to draft", async () => {
  mocks.first = ask;
  await open();
  expect(list()?.textContent).toContain("What you finished today is picked. Nothing is shared until you post it.");
  expect(ticked().filter((t) => t.startsWith("x")).join()).toMatch(/Fix the link.*Water the plants/);
  expect(ticked().filter((t) => t.startsWith("-")).join()).toMatch(/Book the room/);
  expect(list()?.textContent).not.toContain("Old work");
  expect(area("Completed").value).toBe("");
  await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Add to draft")?.click(); });
  expect(area("Completed").value).toBe("- Fix the link\n- Water the plants");
});

it("a draft that is there stays, is said to stay, and is added to", async () => {
  mocks.store.set(draftKey({ workspace: "local:one" }), { done: "- My own words", next: "", blockers: "", health: "on_track", at: NOW - 3600_000 });
  await open();
  for (const fn of mocks.hand) await act(async () => { fn(ask); });
  await tick();
  expect(area("Completed").value).toBe("- My own words");
  expect(list()?.textContent).toContain("Your draft below stays, and what you pick is added to it.");
  await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Add to draft")?.click(); });
  expect(area("Completed").value).toBe("- My own words\n- Fix the link\n- Water the plants");
});

it("the same ask twice gathers once, and an old or odd one not at all", async () => {
  await open();
  for (const p of [{ ...ask, at: NOW - 600_000 }, { fromDay: "2026-12-23", at: NOW }, { fromDay: "today", at: NOW }]) for (const fn of mocks.hand) await act(async () => { fn(p); });
  await tick();
  expect([list(), mocks.reads]).toEqual([null, 0]);
  for (let i = 0; i < 2; i++) for (const fn of mocks.hand) await act(async () => { fn(ask); });
  await tick();
  expect([!!list(), mocks.reads]).toEqual([true, 1]);
});
