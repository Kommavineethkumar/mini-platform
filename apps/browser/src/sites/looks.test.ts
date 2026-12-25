import { signal } from "@preact/signals";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Look, LooksState } from "@mini/sdk/page-look";

const O = "http://localhost:5173";
const T = { title: "Shop", pinned: false, private: false, agent: false, lastActive: 1 };
const tabs = signal({ tabs: [] as Record<string, unknown>[] });
const pages = signal<Record<string, { wvId: string }>>({});
const h = vi.hoisted(() => ({ page: {} as Record<string, unknown>, log: [] as unknown[], dirty: false, looks: "old", reload: vi.fn(async () => {}), dispatch: vi.fn(async () => {}), sent: [] as string[] }));
vi.mock("../state", () => ({ get tabs() { return tabs; }, dispatch: h.dispatch }));
vi.mock("../mini", () => ({ mini: { ui: { openView: vi.fn() } } }));
vi.mock("../tabManager", () => ({ FORM_DIRTY_SCRIPT: "DIRTY" }));
vi.mock("../webview", () => ({ wv: { consoleLog: async () => ({ entries: h.log, next: 0 }) } }));
vi.mock("../pages", () => ({ get pages() { return pages; }, control: h.reload, evalIn: async (id: string, s: string) => { h.sent.push(id); return s === "DIRTY" ? h.dirty : { ...h.page }; } }));
vi.mock("./shots", () => ({ shoot: async () => ({ of: h.looks }), seenIn: (a: { of: string }, b: { of: string }) => (a.of === b.of ? null : { region: "x" }), placeOf: () => null, pictureOf: () => ({ before: "b", after: "a", w: 4, h: 3, all: false }) }));
const { Looks } = await import("./looks");

let now = 1000;
const heard: Look[][] = [];
const make = () => new Looks({ publish: (s: LooksState) => { heard.push(s.looks); }, now: () => now, sleep: async (ms) => { now += ms; await Promise.resolve(); } });
const page = (o: Record<string, unknown>) => { h.page = { born: 500, hot: 0, live: true, ready: true, moved: 0, uses: true, overlay: null, blank: false, high: 900, ...o }; };
beforeEach(() => {
  now = 1000; heard.length = 0; h.log = []; h.dirty = false; h.looks = "old"; h.sent = []; h.reload.mockReset(); h.dispatch.mockClear(); page({});
  tabs.value = { tabs: [{ ...T, id: "t1", url: `${O}/` }] }; pages.value = { t1: { wvId: "w1" } };
});

describe("what became of the page after a run", () => {
  it("says that it looks otherwise, with its picture and the errors it has now", async () => {
    const l = make(); l.hold("c1"); await new Promise((r) => setTimeout(r));
    page({ hot: 1500 }); h.looks = "new"; h.log = [{ seq: 1, level: "error", text: "Uncaught Error: No beans", source: `${O}/src/a.js`, line: 1, ts: 1600 }];
    await l.turn("c1", ["src/a.js"]);
    expect(heard.at(-1)).toMatchObject([{ key: "c1", address: "localhost:5173", look: "changed", errors: 1 }]);
    expect(l.picture("c1")).toMatchObject({ before: "b", after: "a" }); expect(l.picture("other")).toBeNull();
    expect(l.show("c1")).toBe(true); expect(h.dispatch).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }));
    // Said twice, and runs that only talked: what was seen stays.
    l.hold("c1"); await l.turn("c1", ["src/a.js"]); for (let i = 0; i < 9; i++) l.hold(`talk-${i}`);
    expect(heard.at(-1)).toMatchObject([{ key: "c1", look: "changed" }]);
  });

  it("says when it looks the same, and nothing of a page that did not take the code in", async () => {
    const l = make(); l.hold("c1"); page({ hot: 1500 }); await l.turn("c1", ["src/a.js"]);
    expect(heard.at(-1)).toMatchObject([{ look: "same", errors: 0 }]); expect(l.picture("c1")).toBeNull();
    l.hold("c2"); page({ live: false, uses: false }); h.looks = "new"; const n = heard.length; await l.turn("c2", ["docs/a.md"]);
    expect(heard).toHaveLength(n); await l.turn("never held", ["src/a.js"]); expect(heard).toHaveLength(n);
  });

  it("loads a plain page that uses the file again, never over what was typed into it", async () => {
    page({ live: false }); const l = make(); l.hold("c1");
    h.dirty = true; await l.turn("c1", ["index.html"]); expect(h.reload).not.toHaveBeenCalled();
    h.dirty = false; h.reload.mockImplementation(async () => { page({ live: false, born: now }); h.looks = "new"; });
    l.hold("c2"); await l.turn("c2", ["index.html"]);
    expect(h.reload).toHaveBeenCalledTimes(1); expect(heard.at(-1)).toMatchObject([{ look: "changed" }]);
  });

  it("a broken build is told as errors, and a private tab or an agent's is never read", async () => {
    const l = make(); l.hold("c1"); await new Promise((r) => setTimeout(r)); page({ hot: 0, overlay: { words: "Unexpected token\nsrc/a.js:1:1", place: "" } }); await l.turn("c1", ["src/a.js"]);
    expect(heard.at(-1)).toMatchObject([{ look: "same", errors: 1 }]);
    h.sent = []; tabs.value = { tabs: [{ ...T, id: "t1", url: `${O}/`, private: true }, { ...T, id: "t2", url: `${O}/`, agent: true }, { ...T, id: "t3", url: "https://example.com/" }] };
    pages.value = { t1: { wvId: "1" }, t2: { wvId: "2" }, t3: { wvId: "3" } }; l.hold("c3"); await l.turn("c3", ["src/a.js"]);
    expect(h.sent).toEqual([]);
  });
});
