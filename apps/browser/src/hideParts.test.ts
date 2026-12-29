// @vitest-environment happy-dom
// Hide parts of a site, the Browser's half: which pages are told, what is kept and what never is, and pointing at parts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { type HiddenPart, HIDE_KEY, pageMark, partPlace, partsFor, PARTS_MAX, readHidden, readMark, readTaken, stateWords, withParts } from "./core/hideParts";

const h = vi.hoisted(() => ({
  evals: [] as { id: string; what: string; script: string }[], kv: new Map<string, unknown>(), hear: [] as ((e: unknown) => void)[], fail: false, answer: undefined as unknown, taken: undefined as unknown,
  pick: undefined as undefined | { onChange(s: unknown): void; onEnd(how: string): void }, stopped: 0, workspace: "w", colour: [] as string[],
}));
const mark = (words: string) => ({ tag: "div", id: "", cls: ["promo"], stems: [], attrs: [], role: "", name: "", head: "", words, src: "", nth: 1, up: [], lay: "flow", one: true });
vi.mock("./state", () => ({ tabs: signal({ tabs: [], activeId: null }), settings: signal({ labsHideParts: false }), activeTab: signal(null) }));
vi.mock("./pages", () => ({ pages: signal({}), visible: signal(true), pageColorAgain: (id: string) => { h.colour.push(id); }, evalIn: async (_t: string, s: string) => { h.evals.push({ id: "pick", what: /t\.step\(/.test(s) ? "step" : "take", script: s }); return h.taken; } }));
vi.mock("./partsPicker", () => ({ pickParts: async (_t: string, o: never) => { h.pick = o; return { stop: () => { h.stopped++; }, key: () => {}, drop: () => {}, widen: () => {} }; } }));
vi.mock("./webview", () => ({ wv: {
  onEvent: (fn: (e: unknown) => void) => { h.hear.push(fn); return () => { h.hear.splice(h.hear.indexOf(fn), 1); }; },
  eval: async (id: string, s: string) => {
    const what = s.includes("t.set(") ? "set" : /t\?t\.(\w+)\(/.exec(s)?.[1] ?? "letGo";
    h.evals.push({ id, what, script: s });
    if (h.answer !== undefined) return h.answer;
    return what === "set" || what === "say" ? { host: "news.example", mode: "on", parts: [...s.matchAll(/"id":"(p[0-9a-f]{12})"/g)].map((m) => ({ id: m[1], state: "hidden" })) } : true;
  },
} }));
vi.mock("./mini", () => ({ mini: {
  context: { get workspace() { return h.workspace; } }, on: () => () => {},
  kv: { get: async (k: string) => h.kv.get(k), set: async () => {}, compareExchange: async (k: string, _o: unknown, v: unknown) => { if (h.fail) throw new Error("full"); h.kv.set(k, v); return true; } },
} }));

const { settings, tabs, activeTab } = await import("./state") as unknown as Record<string, { value: unknown }>;
const { pages } = await import("./pages") as unknown as { pages: { value: unknown } };
const lab = await import("./hidePartsLab");
const live = await import("./hideParts");
const pick = await import("./hidePartsPick");
/** The value, or a test that says it is not there. */
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const id = (n: number) => `p${n.toString(16).padStart(12, "0")}`;
const part = (n: number, extra: Partial<HiddenPart> = {}): HiddenPart => ({ id: id(n), d: must(readMark(mark(`Part ${n}`))), kind: "box", at: n, ...extra });
const news = { id: "a", url: "https://news.example/today", private: false, agent: false };
const put = (list: object[]) => { must(tabs).value = { tabs: list, activeId: "a" }; must(activeTab).value = list[0]; pages.value = Object.fromEntries(list.map((t) => [(t as { id: string }).id, { wvId: `w-${(t as { id: string }).id}` }])); };
const what = (t: string) => h.evals.filter((e) => e.id === `w-${t}`).map((e) => e.what);
const last = (t: string, w: string) => h.evals.filter((e) => e.id === `w-${t}` && e.what === w).at(-1)?.script ?? "";
vi.useFakeTimers();
const settle = () => vi.advanceTimersByTimeAsync(60);
let stop: () => void = () => {};

beforeEach(() => {
  pick.stopHiding(); stop(); live.resetHidePartsForTests();
  Object.assign(h, { evals: [], colour: [], fail: false, answer: undefined, stopped: 0, workspace: "w", taken: { ok: true, part: { d: mark("Winter sale"), kind: "box", box: { x: 0, y: 0, w: 1, h: 0.05 } } } }); h.kv.clear();
  must(settings).value = { labsHideParts: true }; put([news]);
});
const begin = async () => { stop = live.startHideParts(); await settle(); };

describe("which pages", () => {
  it("tells a page of a site with hidden parts, and no other page anything", async () => {
    h.kv.set("browser.hiddenParts", { "news.example": [part(1)] });
    put([news, { ...news, id: "b", url: "https://other.example/" }]);
    await begin();
    expect(what("a")[0]).toBe("set"); expect(what("b")).toEqual([]);
    expect(lab.pageParts.value.a?.parts).toEqual({ [id(1)]: { state: "hidden" } });
    expect(lab.hiddenHere("a")).toEqual({ count: 1, paused: false });
    await vi.advanceTimersByTimeAsync(300);
    expect(h.colour).toEqual(["a"]); // Mini's bar had the colour of the bar that went.
  });
  it("a private tab is not given what was kept, and an Agent's tab never anything", async () => {
    h.kv.set("browser.hiddenParts", { "news.example": [part(1)] });
    put([{ ...news, private: true }, { ...news, id: "b", agent: true }]);
    await begin();
    expect(h.evals).toEqual([]);
    expect(lab.holdStart({ ...news, private: true } as never)).toEqual({}); expect(lab.holdStart({ ...news, agent: true } as never)).toEqual({});
    expect(lab.holdStart(news as never)).toEqual({ startHold: ["news.example"] });
  });
  it("tells each new document again, and lets a waiting page go where nothing is hidden any more", async () => {
    h.kv.set("browser.hiddenParts", { "news.example": [part(1)] });
    await begin(); lab.holdStart(news as never); h.evals = [];
    for (const fn of h.hear) fn({ type: "webview.event", id: "w-a", event: "loading", url: news.url });
    await settle(); expect(what("a")).toContain("set");
    await live.showAgain(news, [id(1)]); await settle();
    expect(what("a").slice(-2)).toEqual(["stop", "letGo"]);
  });
  it("believes only an answer of the site itself", async () => {
    h.kv.set("browser.hiddenParts", { "news.example": [part(1)] }); h.answer = { host: "evil.example", mode: "on", parts: [{ id: id(1), state: "hidden" }] };
    await begin(); expect(lab.pageParts.value).toEqual({});
  });
  it("takes every page back when the switch goes off", async () => {
    h.kv.set("browser.hiddenParts", { "news.example": [part(1)] }); await begin();
    must(settings).value = { labsHideParts: false }; await settle();
    expect(what("a").at(-1)).toBe("stop"); expect(lab.hiddenHere("a")).toBeNull(); expect(lab.holdStart(news as never)).toEqual({});
  });
  it("pauses a site and goes on", async () => {
    h.kv.set("browser.hiddenParts", { "news.example": [part(1)] }); await begin();
    live.setPaused(news, true); await settle(); expect(last("a", "set")).toContain('t.show("off")'); expect(h.kv.get("browser.hiddenParts")).toEqual({ "news.example": [part(1)] });
    live.setPaused(news, false); await settle(); expect(last("a", "set")).toContain('return t.show("on")');
  });
  it("lays the parts out of sight while an agent reads, and puts them away after, also when the reading fails", async () => {
    h.kv.set("browser.hiddenParts", { "news.example": [part(1)] }); await begin(); h.evals = [];
    expect(await lab.readWhole("a", async () => { h.evals.push({ id: "w-a", what: "read", script: "" }); return 7; })).toBe(7);
    expect(h.evals.map((e) => e.what)).toEqual(["show", "read", "show"]); expect(h.evals[0]?.script).toContain("aside"); expect(h.evals[2]?.script).toContain('"on"');
    await expect(lab.readWhole("a", async () => { throw new Error("no"); })).rejects.toThrow("no"); expect(h.evals.at(-1)?.script).toContain('"on"');
  });
});

describe("pointing at parts", () => {
  const press = async (n: number) => { must(h.pick).onChange({ parts: [], hand: { path: "#x", n } }); await settle(); };
  it("hides one after another, keeps them for the site, and undoes the last", async () => {
    await begin(); expect(await pick.startHiding("a")).toBe(true);
    await press(1); must(h.pick).onChange({ parts: [], hand: { path: "#x", n: 1 } }); await settle(); await press(2);
    expect(h.evals.filter((e) => e.what === "take")).toHaveLength(2);
    const kept = () => (h.kv.get("browser.hiddenParts") as Record<string, HiddenPart[]>)["news.example"] ?? [];
    expect(kept()).toHaveLength(2); expect(kept()[0]).toMatchObject({ d: { words: "Winter sale" } }); expect(kept()[0]).not.toHaveProperty("page");
    await pick.undoHide(); expect(kept()).toHaveLength(1);
    await pick.setOnly(true); expect(kept()[0]?.page).toBe("/today"); await pick.setOnly(false); expect(kept()[0]).not.toHaveProperty("page");
    pick.stopHiding(); expect(h.stopped).toBe(1); expect(kept()).toHaveLength(1);
  });
  it("does not carry a queued Only on this page choice into a fresh pointing round", async () => {
    await begin(); expect(await pick.startHiding("a")).toBe(true);
    let finish!: (answer: unknown) => void;
    h.taken = new Promise(resolve => { finish = resolve; });
    await press(1);
    expect(h.evals.filter(e => e.what === "take")).toHaveLength(1);
    const old = pick.setOnly(true);
    pick.stopHiding(); expect(await pick.startHiding("a")).toBe(true);
    expect(pick.hiding.value?.only).toBe(false);
    finish({ no: "gone" });
    await old;
    expect(pick.hiding.value?.only).toBe(false);
    expect(pick.hiding.value?.done).toEqual([]);
    expect(h.kv.size).toBe(0);
    await pick.setOnly(true);
    expect(pick.hiding.value?.only).toBe(true);
    expect(h.kv.size).toBe(0);
  });
  it("says why a part stays, and keeps nothing", async () => {
    await begin(); await pick.startHiding("a"); h.taken = { no: "asks" }; await press(1);
    expect(pick.hiding.value?.note?.text).toBe("This part asks you to subscribe or sign in, so it stays."); expect(h.kv.size).toBe(0);
  });
  it("in a private tab holds until the tab closes and writes nothing", async () => {
    put([{ ...news, private: true }]); await begin(); await pick.startHiding("a"); await press(1);
    expect(h.kv.size).toBe(0); expect(live.siteParts({ ...news, private: true })).toHaveLength(1); expect(live.siteParts(news)).toEqual([]);
    put([]); await settle(); expect(live.privately.value).toEqual({});
  });
  it("says so when it can't be kept for next time", async () => {
    await begin(); await pick.startHiding("a"); h.fail = true; await press(1);
    expect(pick.hiding.value?.note?.text).toContain("couldn't keep it"); expect(live.siteParts(news)).toHaveLength(1);
  });
  it("starts nowhere it may not", async () => {
    put([{ ...news, agent: true }]); expect(await pick.startHiding("a")).toBe(false);
    put([{ ...news, url: "mini://history" }]); expect(await pick.startHiding("a")).toBe(false);
    put([news]); must(settings).value = { labsHideParts: false }; expect(await pick.startHiding("a")).toBe(false);
  });
});

describe("what is kept and what a page says", () => {
  const site = (s: string) => /^[a-z.]+$/.test(s);
  it("leaves out anything unusable, and never widens one page to the site", () => {
    expect(readHidden({ "news.example": [part(1), { ...part(2), d: { tag: "body" } }, { ...part(3), page: "nonsense" }, { ...part(4), id: "x" }, part(1)], "BAD KEY": [part(5)], "b.example": "x" }, site)).toEqual({ "news.example": [part(1)] });
    expect(readHidden("x", site)).toEqual({});
  });
  it("drops the oldest over the limit", () => {
    let s = {}; for (let i = 0; i < PARTS_MAX + 5; i++) s = withParts(s, `s${i % 20}.example`, (l) => [...l, part(i)]);
    const all = Object.values(s as Record<string, HiddenPart[]>).flat();
    expect(all).toHaveLength(PARTS_MAX); expect(Math.min(...all.map((p) => p.at))).toBe(5);
  });
  it("checks a page's answer before use", () => {
    expect(readTaken({ no: "because" })).toBeNull(); expect(readTaken({ ok: true, part: { d: { ...mark("x"), cls: ['a"]{}', "ok"] }, kind: "evil", box: { x: 9, y: 0, w: NaN, h: 1 } } })).toMatchObject({ part: { d: { cls: ["ok"] }, kind: "box" } });
    expect(readTaken({ ok: true, part: { d: { tag: "main" } } })).toBeNull();
  });
  it("knows a page by its path and question, not by what followed the person there", () => {
    expect(pageMark("https://a.example/x?b=2&a=1&utm_source=mail")).toBe(pageMark("https://a.example/x?a=1&b=2#top"));
    expect(pageMark("https://a.example/x?a=secret")).not.toContain("secret");
    expect(partsFor([part(1), part(2, { page: "/x" })], "https://a.example/y").map((p) => p.at)).toEqual([1]);
  });
  it("says in words where a part was and what became of it", () => {
    expect(partPlace({ x: 0.8, y: 0.9, w: 0.1, h: 0.05 })).toBe("Bottom right"); expect(partPlace({ x: 0, y: 0, w: 1, h: 0.06 })).toBe("At the top"); expect(partPlace({ x: 0, y: 0, w: 1, h: 1 })).toBe("Over the whole page");
    expect(stateWords({ state: "many" }, true, false)).toContain("nothing is hidden"); expect(stateWords(undefined, false, false)).toBe("Only on another page");
    expect(HIDE_KEY).toBe("__miniHideParts");
  });
});
