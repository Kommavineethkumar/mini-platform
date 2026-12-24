import { signal } from "@preact/signals";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Site, SitesState } from "@mini/sdk/site";

const O = "http://localhost:5173";
const T = { title: "Shop", pinned: false, private: false, agent: false, lastActive: 1 };
const tabs = signal({ tabs: [{ ...T, id: "t1", url: `${O}/` }] as Record<string, unknown>[] });
const pages = signal<Record<string, { wvId: string }>>({ t1: { wvId: "w1" } });
const h = vi.hoisted(() => ({ page: {} as Record<string, unknown>, log: [] as unknown[], dirty: false, on: new Set<(e: unknown) => void>(), reload: vi.fn(async () => {}), places: [] as unknown[], sent: [] as string[], open: vi.fn(), dispatch: vi.fn(async () => {}) }));
vi.mock("../state", () => ({ get tabs() { return tabs; }, dispatch: h.dispatch }));
vi.mock("../mini", () => ({ mini: { ui: { openView: h.open } } }));
vi.mock("../tabManager", () => ({ FORM_DIRTY_SCRIPT: "DIRTY" }));
vi.mock("../webview", () => ({ wv: { onEvent: (fn: (e: unknown) => void) => { h.on.add(fn); return () => h.on.delete(fn); }, consoleLog: async () => ({ entries: h.log, next: 0 }) } }));
vi.mock("../pages", () => ({
  get pages() { return pages; }, control: h.reload,
  evalIn: async (id: string, s: string) => {
    if (s === "DIRTY") return h.dirty;
    const ask = JSON.parse(/\}\)\((\{.*\}), (?:null|\()/s.exec(s)?.[1] ?? "null") as { do: string };
    h.sent.push(`${id} ${ask.do}`);
    return ask.do === "find" ? true : ask.do === "take" ? { done: true, places: h.places } : { ...h.page };
  },
}));
const { Sites } = await import("./live");

let now = 1000;
const heard: Site[][] = [];
const last = (): Site => { const s = heard.at(-1)?.[0]; if (!s) throw new Error("no page"); return s; };
/** Time that only goes by while something waits for it. */
const sleep = async (ms: number) => { now += ms; await Promise.resolve(); };
const make = () => { const s = new Sites({ publish: (x: SitesState) => { heard.push(x.sites); }, now: () => now, sleep }); s.begin(); return s; };
const settled = async () => { for (let i = 0; i < 40; i++) await vi.advanceTimersByTimeAsync(20); };
const page = (o: Record<string, unknown>) => { h.page = { born: 500, hot: 0, live: true, ready: true, moved: 0, uses: true, overlay: null, blank: false, ...o }; };
const say = (e: Record<string, unknown>) => { for (const fn of h.on) fn(e); };
const err = (text: string, line: number, ts: number) => ({ seq: ts, level: "error", text, source: `${O}/src/Plans.jsx`, line, ts });

beforeEach(() => {
  vi.useFakeTimers(); now = 1000; heard.length = 0; h.on.clear(); h.log = []; h.dirty = false; h.places = []; h.sent = []; h.reload.mockClear(); h.reload.mockImplementation(async () => {}); page({});
  tabs.value = { tabs: [{ ...T, id: "t1", url: `${O}/` }] }; pages.value = { t1: { wvId: "w1" } };
});

describe("the pages from this computer", () => {
  it("tells a page's errors with the file and line they were built from, and again when it says another", async () => {
    h.log = [err("Uncaught Error: old", 3, 400), err("Uncaught Error: No beans", 40, 900)];
    h.places = [{ file: "Plans.jsx", base: "/src/Plans.jsx", line: 10 }];
    const s = make(); await settled();
    expect(last()).toMatchObject({ id: "t1", address: "localhost:5173", busy: false, total: 1, errors: [{ words: "No beans", path: "/src/Plans.jsx", line: 10 }] });
    h.log = []; say({ id: "w1", event: "console", level: "error" }); await settled();
    expect(last().total).toBe(0);
    s.close(); const n = heard.length; say({ id: "w1", event: "loaded" }); await settled();
    expect(heard.length).toBe(n);
  });

  it("notices what another tool did to the code", async () => {
    const s = make(); await settled();
    page({ overlay: { words: "Unexpected token\nsrc/Plans.jsx:12:5", place: "" } }); await vi.advanceTimersByTimeAsync(3000); await settled();
    expect(last()).toMatchObject({ total: 1, errors: [{ words: "Unexpected token", line: 12 }] });
    page({ hot: 1500 }); await vi.advanceTimersByTimeAsync(3000); await settled();
    expect(last()).toMatchObject({ total: 0, at: 1500 }); s.close();
  });

  it("never reads a private tab, an agent's, or a page from anywhere else", async () => {
    tabs.value = { tabs: [{ ...T, id: "p", url: `${O}/`, private: true }, { ...T, id: "a", url: `${O}/`, agent: true }, { ...T, id: "w", url: "https://example.com/" }, { ...T, id: "asleep", url: `${O}/` }] };
    pages.value = { p: { wvId: "1" }, a: { wvId: "2" }, w: { wvId: "3" } };
    const s = make(); await settled(); s.check("s-1", ["src/a.js"]); await settled();
    expect(h.sent).toEqual([]); expect(heard.at(-1)).toEqual([]); s.close();
  });

  it("follows the tab to another address while a read is going", async () => {
    const s = make(); await vi.advanceTimersByTimeAsync(1);
    h.log = [err("Uncaught Error: Here", 1, 900)];
    tabs.value = { tabs: [{ ...T, id: "t1", url: `${O}/pricing` }] }; await settled();
    expect(last()).toMatchObject({ address: "localhost:5173/pricing", total: 1, busy: false }); s.close();
  });
});

describe("after a save", () => {
  it("a page that takes the code in by itself is not loaded again", async () => {
    const s = make(); await settled();
    s.check("s-1", ["src/Plans.jsx"]); page({ hot: now + 100 }); await settled();
    expect(last()).toMatchObject({ busy: false, after: { save: "s-1", what: "updated" }, at: 1100 });
    expect(h.reload).not.toHaveBeenCalled(); s.close();
  });
  it("a plain page that uses the file is loaded again, and not over what was typed", async () => {
    page({ live: false }); const s = make(); await settled();
    h.reload.mockImplementation(async () => { page({ live: false, born: now }); });
    s.check("s-1", ["plain/index.html"]); await settled();
    expect(h.reload).toHaveBeenCalledWith("t1", "reload"); expect(last().after).toEqual({ save: "s-1", what: "loaded" });
    h.dirty = true; h.reload.mockClear();
    s.check("s-2", ["plain/index.html"]); await settled();
    expect(h.reload).not.toHaveBeenCalled(); expect(last().after).toEqual({ save: "s-2", what: "waits" }); s.close();
  });
  it("a page that has nothing to do with the file is left alone", async () => {
    page({ live: false, uses: false }); const s = make(); await settled();
    s.check("s-1", ["notes.md"]); await settled();
    expect(last()).toMatchObject({ busy: false, after: { what: "same" } }); expect(h.reload).not.toHaveBeenCalled(); s.close();
  });
  it("a page whose code had stopped is loaded again once the fix is in", async () => {
    page({ blank: true }); const s = make(); await settled();
    h.reload.mockImplementation(async () => { page({ born: now + 5 }); });
    s.check("s-1", ["src/Plans.jsx"]); page({ blank: true, hot: now + 100 }); await settled();
    expect(h.reload).toHaveBeenCalledTimes(1); expect(last().after?.what).toBe("loaded"); s.close();
  });
  it("what the build shows over the page counts as the new state of the page", async () => {
    const s = make(); await settled();
    s.check("s-1", ["src/Plans.jsx"]); page({ overlay: { words: "/w/src/Plans.jsx: Unexpected token (12:5)", place: "/w/src/Plans.jsx:12:5" } }); await settled();
    expect(last()).toMatchObject({ total: 1, errors: [{ words: "Unexpected token", path: "/w/src/Plans.jsx", line: 12 }], after: { what: "updated" } }); s.close();
  });
  it("brings the page forward when asked, and only one it follows", async () => {
    const s = make(); await settled();
    expect(s.show("t9")).toBe(false); expect(s.show("t1")).toBe(true);
    expect(h.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "activate", id: "t1" })); expect(h.open).toHaveBeenCalled(); s.close();
  });
});
