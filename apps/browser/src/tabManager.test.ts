// Tab lifecycle: which background pages stay open (budget, idle, memory pressure) and which are never discarded.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab, TabsState } from "./core/types";
import { sections, tabsReducer } from "./core/tabs";
import {
  BUDGET_SETTLE_MS, FORM_CHECK_MS, LIFECYCLE_CHECK_MS, createTabManager, discardable, forPressure, lifeOf, overBudget,
  pressureLevelOf, type LifeView, type PressureLevel,
} from "./tabManager";

const MIN = 60_000;
const tab = (id: string, lastActive: number, extra: Partial<Tab> = {}): Tab =>
  ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive, ...extra });

/** A view over `tabs` where the ids in `open` have a page; mutable so a test can change it between decisions. */
function makeView(list: Tab[], activeId: string, open: string[] = list.map((t) => t.id)) {
  const state = { tabs: { tabs: list, groups: [], activeId, rev: 0 } as TabsState, open: new Set(open), audible: new Set<string>(), protect: new Set<string>() };
  const view = (): LifeView => ({
    tabs: state.tabs, hasPage: (id) => state.open.has(id), audible: state.audible, protect: (id) => state.protect.has(id),
  });
  return { state, view };
}

describe("lifeOf", () => {
  it("names the four states", () => {
    const { state, view } = makeView([tab("a", 0), tab("b", 0), tab("c", 0, { sleeping: true }), tab("d", 0)], "a", ["a", "b"]);
    const by = (id: string) => lifeOf(state.tabs.tabs.find((t) => t.id === id) as Tab, view());
    expect([by("a"), by("b"), by("c"), by("d")]).toEqual(["live", "frozen", "discarded", "restorable"]);
  });
});

describe("discardable", () => {
  const { state, view } = makeView([
    tab("active", 0), tab("agent", 0, { agent: true }), tab("loud", 0), tab("pin", 0, { pinned: true }), tab("busy", 0),
    tab("plain", 0), tab("closed", 0),
  ], "active", ["active", "agent", "loud", "pin", "busy", "plain"]);
  state.audible.add("loud");
  state.protect.add("busy");
  const t = (id: string) => state.tabs.tabs.find((x) => x.id === id) as Tab;

  it("never discards the active tab, an agent tab, a tab playing sound or one the page module protects", () => {
    for (const id of ["active", "agent", "loud", "busy"]) {
      for (const r of ["idle", "budget", "warning", "critical"] as const) expect(discardable(t(id), view(), r)).toBe(false);
    }
  });
  it("has nothing to discard when the tab has no page", () => {
    expect(discardable(t("closed"), view(), "critical")).toBe(false);
  });
  it("treats pinned tabs like any other background tab, for every reason", () => {
    for (const r of ["idle", "budget", "warning", "critical"] as const) {
      expect(discardable(t("pin"), view(), r)).toBe(true);
      expect(discardable(t("plain"), view(), r)).toBe(true);
    }
  });
});

describe("a discarded pinned tab", () => {
  it("keeps its pinned slot, title and address, and wakes on activation", () => {
    const list = [tab("p", 5, { pinned: true, title: "Mail" }), tab("a", 99), tab("b", 50)];
    const { state, view } = makeView(list, "a");
    // The budget picks the pinned tab first: it is the least recently used.
    expect(overBudget(view(), 2)).toEqual(["p"]);
    let s = tabsReducer(state.tabs, { type: "sleep", id: "p" });
    const slept = s.tabs[0];
    if (!slept) throw new Error("no slept tab");
    expect(slept).toMatchObject({ id: "p", pinned: true, title: "Mail", url: "https://p.example/", sleeping: true });
    expect(sections(s).pinned.map((x) => x.id)).toEqual(["p"]);
    state.tabs = s; state.open.delete("p");
    expect(lifeOf(slept, view())).toBe("discarded");
    // Activating it (a click in the strip) clears `sleeping`; pages.ts then makes the page and loads the address again.
    s = tabsReducer(s, { type: "activate", id: "p", now: 200 });
    expect(s.activeId).toBe("p");
    expect(s.tabs[0]).toMatchObject({ id: "p", pinned: true, title: "Mail", sleeping: false });
  });
});

describe("overBudget", () => {
  it("closes the least recently used pages beyond the limit, oldest first", () => {
    const { view } = makeView([tab("a", 50), tab("b", 10), tab("c", 30), tab("d", 20), tab("e", 40)], "a");
    expect(overBudget(view(), 3)).toEqual(["b", "d"]);
  });
  it("counts protected pages towards the limit but never picks them", () => {
    const { state, view } = makeView([tab("a", 50), tab("b", 10, { agent: true }), tab("c", 30), tab("d", 20)], "a");
    state.audible.add("d");
    expect(overBudget(view(), 2)).toEqual(["c"]);
  });
  it("does nothing at 0 (no limit) or under the limit", () => {
    const { view } = makeView([tab("a", 1), tab("b", 2), tab("c", 3)], "a");
    expect(overBudget(view(), 0)).toEqual([]);
    expect(overBudget(view(), 3)).toEqual([]);
  });
});

describe("forPressure", () => {
  const { view } = makeView([tab("a", 99), tab("b", 10), tab("c", 20), tab("d", 30), tab("e", 40), tab("p", 5, { pinned: true })], "a");
  it("closes the older half of the eligible pages on a warning, pinned ones included", () => {
    expect(forPressure(view(), "warning")).toEqual(["p", "b", "c"]);
  });
  it("closes every eligible page on critical, pinned ones included", () => {
    expect(forPressure(view(), "critical")).toEqual(["p", "b", "c", "d", "e"]);
  });
  it("does nothing at normal", () => {
    expect(forPressure(view(), "normal")).toEqual([]);
  });
});

describe("pressureLevelOf", () => {
  it("reads the level from the event or its payload and rejects anything else", () => {
    expect(pressureLevelOf({ level: "warning" })).toBe("warning");
    expect(pressureLevelOf({ payload: { level: "critical" } })).toBe("critical");
    expect(pressureLevelOf({ level: "huge" })).toBeUndefined();
    expect(pressureLevelOf(null)).toBeUndefined();
  });
});

describe("createTabManager", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function setup(opts: { max?: number; minutes?: number; dirty?: (id: string) => Promise<boolean | undefined> } = {}) {
    const now = 100 * MIN;
    const v = makeView([tab("a", now), tab("b", now - 40 * MIN), tab("c", now - 20 * MIN), tab("d", now - 1 * MIN)], "a");
    let emit: ((l: PressureLevel) => void) | undefined;
    const off = vi.fn();
    const discard = vi.fn(async (id: string) => { v.state.open.delete(id); });
    const m = createTabManager({
      view: v.view, settings: () => ({ maxLiveTabs: opts.max ?? 0, sleepAfterMinutes: opts.minutes ?? 0 }), discard,
      formDirty: opts.dirty, refreshAudio: async () => {}, now: () => now,
      onPressure: (cb) => { emit = cb; return off; },
    });
    return { m, v, discard, off, emit: (l: PressureLevel) => emit?.(l) };
  }

  it("collapses a burst of opened pages into one budget check", async () => {
    const { m, discard } = setup({ max: 2 });
    m.pageOpened(); m.pageOpened(); m.pageOpened();
    expect(discard).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(BUDGET_SETTLE_MS);
    expect(discard.mock.calls.map((c) => c[0])).toEqual(["b", "c"]);
    m.stop();
  });

  it("sleeps idle tabs on the periodic check", async () => {
    const { m, discard } = setup({ minutes: 30 });
    await vi.advanceTimersByTimeAsync(LIFECYCLE_CHECK_MS);
    expect(discard.mock.calls.map((c) => c[0])).toEqual(["b"]);
    m.stop();
  });

  it("acts on the host's memory pressure and unsubscribes on stop", async () => {
    const { m, discard, off, emit } = setup();
    emit("normal");
    await vi.advanceTimersByTimeAsync(0);
    expect(discard).not.toHaveBeenCalled();
    emit("critical");
    await vi.advanceTimersByTimeAsync(0);
    expect(discard.mock.calls.map((c) => c[0]).sort()).toEqual(["b", "c", "d"]);
    m.stop();
    expect(off).toHaveBeenCalled();
  });

  it("keeps a page with typed-in input; an unanswered check keeps it too, except under critical pressure", async () => {
    const dirty = vi.fn((id: string) => id === "b" ? Promise.resolve(true) : new Promise<boolean | undefined>(() => {}));
    const warn = setup({ dirty });
    const pw = warn.m.run("warning");
    await vi.advanceTimersByTimeAsync(FORM_CHECK_MS * 3);
    expect(await pw).toEqual([]);
    warn.m.stop();

    const crit = setup({ dirty });
    const pc = crit.m.run("critical");
    await vi.advanceTimersByTimeAsync(FORM_CHECK_MS * 3);
    expect((await pc).sort()).toEqual(["c", "d"]);
    crit.m.stop();
  });

  it("re-checks a tab before closing it (it may have been activated meanwhile)", async () => {
    let release: (v: boolean) => void = () => {};
    const { m, v, discard } = setup({ max: 3, dirty: () => new Promise<boolean>((r) => { release = r; }) });
    const p = m.run("budget");
    await vi.advanceTimersByTimeAsync(0);
    v.state.tabs = { ...v.state.tabs, activeId: "b" };
    release(false);
    expect(await p).toEqual([]);
    expect(discard).not.toHaveBeenCalled();
    m.stop();
  });

  it("skips the periodic check while the document is hidden", async () => {
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { m, discard } = setup({ minutes: 30 });
    await vi.advanceTimersByTimeAsync(LIFECYCLE_CHECK_MS * 3);
    expect(discard).not.toHaveBeenCalled();
    vis.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(discard.mock.calls.map((c) => c[0])).toEqual(["b"]);
    vis.mockRestore();
    m.stop();
  });
});
