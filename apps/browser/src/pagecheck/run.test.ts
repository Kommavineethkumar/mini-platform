// @vitest-environment happy-dom
// The live half of a run that is not the order of steps (core/replay.test.ts): what may start, what a picture must cover, and the
// offers to repair a check.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { Target } from "./core/wire";
import type { PageCheck } from "./core/store";
import type { Outcome } from "./core/replay";

const settings = signal({ labsPageChecks: true }), store = new Map<string, unknown>();
const h = vi.hoisted(() => ({ runs: [] as ((o: unknown) => void)[] }));
const tabs = signal({ tabs: [{ id: "t1", url: "https://shop.example/", title: "Shop" }], activeId: "t1" });
vi.mock("../state", () => ({ tabs, settings, dispatch: vi.fn(async () => {}), activeTab: { peek: () => tabs.peek().tabs[0] ?? null }, uid: (p: string) => `${p}_1` }));
vi.mock("../live", () => ({ quietToast: vi.fn(), prompts: signal([]), settlePrompt: vi.fn() }));
vi.mock("../mini", () => ({ mini: { ui: { toastError: vi.fn() }, kv: { set: async (k: string, v: unknown) => { store.set(k, v); }, delete: async (k: string) => { store.delete(k); }, get: async (k: string) => store.get(k) } } }));
vi.mock("../saveText", () => ({ saveBlob: vi.fn() }));
vi.mock("../webview", () => ({ wv: { onEvent: () => () => {}, consoleLog: async () => ({ entries: [], next: 0 }) } }));
vi.mock("../pages", () => ({ webviewIdOf: () => "w1", evalIn: async () => { throw new Error("no page"); }, pages: signal({}), ensurePage: vi.fn(), navigate: vi.fn() }));
vi.mock("../tabActions", () => ({ activate: vi.fn(), closeTab: vi.fn(async () => true), openTab: vi.fn() }));
vi.mock("../linkWarn", () => ({ warnedTabs: signal({}) }));
vi.mock("../profileState", () => ({ heldTabs: signal({}) }));
vi.mock("../orgPolicy", () => ({ blockFor: () => null }));
vi.mock("./core/replay", () => ({ runSteps: () => new Promise((ok) => { h.runs.push(ok); }) }));
const { loadedPicture, maskFrom, offers, runAll, runCheck, sameMask, stopRun, takeRepair } = await import("./run");
const { checkById, checks, loadChecks, runView } = await import("./checks");
const { recording } = await import("./record");

const target = (name: string): Target => ({ role: "button", tag: "button", name, locators: [{ by: "role", role: "button", value: name, of: 1, n: 0 }] });
const check = (id: string): PageCheck => ({ v: 1, id, name: id.toUpperCase(), at: 1, blanks: [], steps: [{ id: "s1", do: "open", url: "https://shop.example/" }, { id: "s3", do: "click", target: target("Join now") }] });
const done = (ok: boolean, more: Partial<Outcome> = {}): Outcome => ({ ok, said: ok ? "Passed" : "Failed at step 2: x", ms: 5, steps: [], repairs: [], kept: {}, ...more });
const finish = async (o: Outcome) => { await vi.waitFor(() => { if (!h.runs.length) throw new Error("no run yet"); }); h.runs.shift()?.(o); };
beforeEach(() => { checks.value = [check("a"), check("b"), check("c")]; h.runs = []; offers.value = {}; runView.value = null; recording.value = null; });

describe("running page checks", () => {
  it("Run all goes on after one that fails, and a check deleted meanwhile is no failure", async () => {
    const all = runAll(["a", "b", "c"]);
    await finish(done(false));
    await vi.waitFor(() => expect(runView.peek()?.checkId).toBe("b"));
    checks.value = checks.peek().filter((c) => c.id !== "c");
    await finish(done(true));
    expect(await all).toEqual({ passed: 1, failed: ["A"], stopped: false });
  });
  it("Stop ends them all", async () => {
    const all = runAll(["a", "b"]);
    await vi.waitFor(() => expect(h.runs).toHaveLength(1));
    stopRun();
    await finish(done(false, { stopped: true }));
    expect(await all).toEqual({ passed: 0, failed: [], stopped: true });
    expect(h.runs).toHaveLength(0);
  });
  it("a second Run all does not touch the one under way, and none starts while recording", async () => {
    const all = runAll(["a", "b"]);
    await expect(runAll(["c"])).rejects.toThrow("Another page check is running.");
    await finish(done(true)); await finish(done(true));
    expect(await all).toEqual({ passed: 2, failed: [], stopped: false });
    recording.value = { tabId: "t1", steps: [], phase: "on", waiting: [], left: [] };
    await expect(runAll(["a"])).rejects.toThrow("A page check is being recorded. Stop that first.");
    await expect(runCheck("a")).rejects.toThrow("A page check is being recorded. Stop that first.");
  });
  it("taking an offer changes that step alone, and only on the press", async () => {
    const r = { stepId: "s3", target: target("Start free trial"), say: "x" };
    const run = runCheck("a");
    await finish(done(false, { repairs: [r] }));
    await run;
    expect(checkById("a")?.steps[1]).toMatchObject({ target: { name: "Join now" } });
    expect(await takeRepair("a", r)).toBe(true);
    expect(checkById("a")?.steps).toMatchObject([{ id: "s1", do: "open" }, { id: "s3", target: { name: "Start free trial" } }]);
    expect(offers.peek().a).toEqual([]);
  });
});

describe("what a picture must cover", () => {
  const mask = { w: 800, h: 600, boxes: [{ x: 10, y: 10, w: 80, h: 20 }] };
  it("nothing is trusted that is not a list of boxes on a page with a size", () => {
    expect(maskFrom(mask)).toEqual(mask);
    for (const bad of [null, {}, { ...mask, boxes: "none" }, { ...mask, w: 0 }, { ...mask, h: Number.NaN }, { ...mask, boxes: Array(501).fill(mask.boxes[0]) }]) expect(maskFrom(bad)).toBeNull();
    expect(maskFrom({ ...mask, boxes: [{ x: "9", y: 1e99, w: -5 }] })?.boxes).toEqual([{ x: 0, y: 0, w: 0, h: 0 }]);
  });
  it("covers that moved while the picture was taken do not count", () => {
    const m = maskFrom(mask);
    expect(m && sameMask(m, maskFrom(mask))).toBe(true);
    expect(m && sameMask(m, maskFrom({ ...mask, boxes: [{ x: 10, y: 60, w: 80, h: 20 }] }))).toBe(false);
    expect(m && sameMask(m, null)).toBe(false);
  });
});

describe("what a run started from another app leans on", () => {
  it("a picture that never loads ends the wait", async () => {
    const img = { onload: null, onerror: null, src: "" } as unknown as HTMLImageElement;
    expect(await loadedPicture(img, "data:image/jpeg;base64,", 5)).toBe(false);
    const soon = loadedPicture(img, "data:image/jpeg;base64,x", 1_000);
    img.onload?.(new Event("load"));
    expect(await soon).toBe(true);
  });
  it("a read that a newer one overtook ends with the newer one's checks", async () => {
    checks.value = [];
    const waits: (() => void)[] = [], rows = { "a": check("a") };
    const { mini } = await import("../mini");
    const kv = mini.kv as unknown as { getPrefix?: (p: string) => Promise<{ key: string; value: unknown }[]> };
    kv.getPrefix = (p) => new Promise((ok) => waits.push(() => ok(p.includes("run") ? [] : [{ key: `${p}a`, value: rows.a }])));
    const first = loadChecks(), second = loadChecks();
    for (const go of waits.slice(0, 2)) go();
    let ended = false;
    void first.then(() => { ended = true; });
    await new Promise((r) => setTimeout(r, 5));
    expect(ended).toBe(false);
    for (const go of waits) go();
    await Promise.all([first, second]);
    delete kv.getPrefix;
    expect(checks.peek().map((c) => c.id)).toEqual(["a"]);
  });
});
