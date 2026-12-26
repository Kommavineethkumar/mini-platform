// What a pop-out window remembers so "Reopen closed window" can bring it back: its own small record of tab ids, written
// as the window changes, marked ended when the window goes away. Against a fake host.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { TabAction } from "./core/tabs";

const h = vi.hoisted(() => ({ slot: { value: "window" as string }, held: [] as string[] }));
const store = new Map<string, unknown>();
const kvSet = vi.fn(async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); });
const kvDelete = vi.fn(async (k: string) => { store.delete(k); });
vi.mock("./mini", () => ({
  standalone: false, viewInstance: () => "w1", viewSlot: () => h.slot.value, onSlot: () => () => {},
  mini: {
    context: { workspace: "ws1" },
    kv: {
      get: async (k: string) => store.get(k), set: kvSet, delete: kvDelete,
      getPrefix: async (p: string) => [...store.entries()].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
      list: async () => [],
    },
    on: () => () => {}, handle: () => {},
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
    cap: vi.fn(async () => ({})),
  },
}));
const heldSignal = signal<string[]>([]);
vi.mock("./pages", () => ({ heldTabs: () => heldSignal.value, owners: signal({}), pages: signal({}) }));

const S = await import("./state");
const { elementView } = await import("./elementView");
const { startWindowMemory } = await import("./windowMemory");

const KEY = "browser.window.w1";
const open = (id: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: Date.now(), ...extra } as TabAction);
const windowWrites = () => kvSet.mock.calls.filter((c) => String(c[0]).startsWith("browser.window."));
const settle = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);
let stop = () => {};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
  store.clear(); kvSet.mockClear(); kvDelete.mockClear();
  h.slot.value = "window"; elementView.value = false; heldSignal.value = [];
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  S.ready.value = true;
  await open("a"); await open("b"); await open("p", { private: true });
});
afterEach(() => { stop(); vi.useRealTimers(); });

describe("window memory", () => {
  it("window_memory_records_the_front_tab_of_a_pop_out_view", async () => {
    await S.dispatch({ type: "activate", id: "b" } as TabAction);
    heldSignal.value = ["a", "b", "p"];
    stop = startWindowMemory();
    await settle();
    expect(store.get(KEY)).toEqual({ v: 1, at: Date.now(), front: "b", held: ["b", "a"] });
    expect(kvSet).toHaveBeenCalledWith(KEY, expect.anything(), "ws1");
  });

  it("a_window_view_writes_its_record_on_change_and_marks_ended_on_pagehide", async () => {
    heldSignal.value = ["a"];
    stop = startWindowMemory();
    await settle();
    expect((store.get(KEY) as { held: string[] }).held).toEqual(["a"]);
    heldSignal.value = ["a", "b"];
    await settle(500);
    expect((store.get(KEY) as { held: string[] }).held).toEqual(["a"]); // debounced: not yet
    await settle(600);
    expect((store.get(KEY) as { held: string[] }).held).toEqual(["a", "b"]);
    window.dispatchEvent(new Event("pagehide"));
    await settle(0);
    expect(store.get(KEY)).toMatchObject({ front: expect.any(String), ended: Date.now() });
  });

  it("refreshes the record every few seconds while the window is open", async () => {
    heldSignal.value = ["a"];
    stop = startWindowMemory();
    await settle();
    const first = (store.get(KEY) as { at: number }).at;
    await settle(5000);
    expect((store.get(KEY) as { at: number }).at).toBeGreaterThan(first);
  });

  it("a_pane_view_writes_nothing", async () => {
    h.slot.value = "pane";
    heldSignal.value = ["a"];
    stop = startWindowMemory();
    await settle(6000);
    expect(windowWrites()).toEqual([]);
  });

  it("an_element_pop_window_writes_nothing", async () => {
    elementView.value = true;
    heldSignal.value = ["a"];
    stop = startWindowMemory();
    await settle(6000);
    expect(windowWrites()).toEqual([]);
  });

  it("deletes its record when the window holds no tab, or goes back to a pane", async () => {
    heldSignal.value = ["a"];
    stop = startWindowMemory();
    await settle();
    expect(store.has(KEY)).toBe(true);
    heldSignal.value = ["p"]; // only a private tab: nothing is remembered
    await settle();
    expect(store.has(KEY)).toBe(false);
    heldSignal.value = ["a"];
    await settle();
    expect(store.has(KEY)).toBe(true);
    h.slot.value = "full-page";
    await settle(5000);
    expect(store.has(KEY)).toBe(false);
  });

  it("a_reload_clears_the_ended_mark", async () => {
    store.set(KEY, { v: 1, at: Date.now() - 1000, ended: Date.now() - 900, front: "a", held: ["a"] });
    heldSignal.value = ["a"];
    stop = startWindowMemory();
    await settle();
    expect(store.get(KEY)).not.toHaveProperty("ended");
  });

  it("at boot, drops records of windows that closed more than a day ago", async () => {
    store.set("browser.window.old", { v: 1, at: Date.now() - 90_000_000, ended: Date.now() - 90_000_000, front: "a", held: ["a"] });
    store.set("browser.window.recent", { v: 1, at: Date.now() - 60_000, ended: Date.now() - 50_000, front: "a", held: ["a"] });
    stop = startWindowMemory();
    await settle();
    expect(store.has("browser.window.old")).toBe(false);
    expect(store.has("browser.window.recent")).toBe(true);
  });

  it("writes nothing when stopped", async () => {
    heldSignal.value = ["a"];
    stop = startWindowMemory();
    stop();
    await settle(6000);
    expect(windowWrites()).toEqual([]);
  });
});
