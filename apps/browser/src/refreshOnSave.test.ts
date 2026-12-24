// @vitest-environment happy-dom
// "Refresh when files are saved": only for a page this computer serves that the person chose it for, after a save in the Editor.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Tab } from "./core/types";

const f = vi.hoisted(() => ({ on: {} as Record<string, (v: unknown) => void>, links: 0, close: vi.fn(), control: vi.fn(async () => {}), evalIn: vi.fn(async (): Promise<unknown> => false), toast: vi.fn(), activate: vi.fn(async () => {}), tabs: null as never as { value: { tabs: unknown[]; activeId: string } }, pages: null as never as { value: Record<string, unknown> } }));
vi.mock("./mini", () => ({ viewInstance: () => "me", mini: { link: { consume: () => { f.links++; return { on: (e: string, fn: (v: unknown) => void) => { f.on[e] = fn; return () => { delete f.on[e]; }; }, close: f.close }; } } } }));
vi.mock("./tabActions", () => ({ activate: f.activate }));
vi.mock("./live", () => ({ quietToast: f.toast }));
vi.mock("./state", () => { f.tabs = signal({ tabs: [], activeId: "a" }) as never; return { tabs: f.tabs }; });
vi.mock("./pages", () => { f.pages = signal({}) as never; return { control: f.control, evalIn: f.evalIn, pages: f.pages, owners: signal({ other: { instance: "another pane", at: Date.now() + 1e9 } }) }; });
const { HELD_WORDS, REFRESH_AFTER_MS, refreshOrigin, refreshesOnSave, resetRefreshOnSave, setRefreshOnSave, showLocalTab, startRefreshOnSave } = await import("./refreshOnSave");

const tab = (id: string, url: string, more: Partial<Tab> = {}) => ({ id, url, title: "", private: false, agent: false, ...more }) as Tab;
const show = (...tabs: Tab[]) => { f.tabs.value = { tabs, activeId: tabs[0]?.id ?? "" }; f.pages.value = Object.fromEntries(tabs.map((t) => [t.id, { wvId: `w-${t.id}` }])); };
let count = 0, stop = () => {};
const save = async (times = 1) => { for (let i = 0; i < times; i++) f.on.state?.({ count: ++count, at: Date.now() }); await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS + 10); };
beforeEach(() => { vi.useFakeTimers(); count = 0; f.links = 0; f.evalIn.mockResolvedValue(false); show(); stop = startRefreshOnSave(); });
afterEach(() => { stop(); resetRefreshOnSave(); vi.clearAllMocks(); vi.useRealTimers(); for (const k of Object.keys(f.on)) delete f.on[k]; });
const page = tab("a", "http://localhost:8000/index.html");
/** The first word of the link is where the count stands. */
const begin = (t = page) => { show(t); setRefreshOnSave(t, true); f.on.state?.({ count, at: Date.now() }); };

it("is off until it is chosen, and asks nothing of the Editor until then", async () => {
  show(page);
  expect(refreshesOnSave(page)).toBe(false);
  expect(f.links).toBe(0);
  begin();
  expect(refreshesOnSave(page)).toBe(true);
  await save();
  expect(f.control).toHaveBeenCalledExactlyOnceWith("a", "reload");
  setRefreshOnSave(page, false);
  expect(f.close).toHaveBeenCalled();
});

it("several files saved together are one refresh", async () => {
  begin();
  await save(4);
  expect(f.control).toHaveBeenCalledTimes(1);
});

it("is there for pages of this computer only, never for a private tab or one of the Agent's", () => {
  expect(refreshOrigin(page)).toBe("http://localhost:8000");
  for (const no of [tab("x", "https://example.com/"), tab("x", "http://192.168.0.4:3000/"), tab("x", page.url, { private: true }), tab("x", page.url, { agent: true }), null]) {
    expect(refreshOrigin(no)).toBeNull();
    if (no) setRefreshOnSave(no, true);
    expect(refreshesOnSave(no)).toBe(false);
  }
});

it("stops by itself when the page goes to another site, also right before the refresh", async () => {
  begin();
  f.evalIn.mockImplementation(async () => { show(tab("a", "https://example.com/")); return false; });
  await save();
  expect(f.control).not.toHaveBeenCalled();
  expect(f.close).toHaveBeenCalled();
});

it("refreshes neither another local server nor a private tab on the same one", async () => {
  begin();
  show(page, tab("b", "http://localhost:3000/"), tab("c", page.url, { private: true }));
  await save();
  expect(f.control.mock.calls).toEqual([["a", "reload"]]);
});

it("leaves a page alone while it holds typed text, says so once, and goes on after", async () => {
  begin();
  f.evalIn.mockResolvedValue(true);
  await save(); await save();
  expect(f.control).not.toHaveBeenCalled();
  expect(f.toast).toHaveBeenCalledExactlyOnceWith(HELD_WORDS);
  f.evalIn.mockResolvedValue(false);
  await save();
  expect(f.control).toHaveBeenCalledTimes(1);
});

it("a local page that is sent again comes forward up to date in its own tab, and only one that this pane may show", async () => {
  show(tab("p", page.url, { private: true }), tab("other", page.url), page);
  expect(await showLocalTab(page.url)).toBe(true);
  expect(f.activate).toHaveBeenCalledExactlyOnceWith("a");
  expect(f.control).toHaveBeenCalledExactlyOnceWith("a", "reload");
  f.evalIn.mockResolvedValue(true); // typed text stays
  await showLocalTab(page.url);
  expect(f.control).toHaveBeenCalledTimes(1);
  show(tab("p", page.url, { private: true }), tab("other", page.url), tab("w", "https://example.com/"));
  expect(await showLocalTab(page.url)).toBe(false);
  expect(await showLocalTab("https://example.com/")).toBe(false);
  expect(f.activate).toHaveBeenCalledTimes(2);
});
