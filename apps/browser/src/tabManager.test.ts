// Tab lifecycle: which background pages stay open (budget, idle, memory pressure) and which are never discarded.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab, TabsState } from "./core/types";
import { sections, tabsReducer } from "./core/tabs";
import {
  BUDGET_SETTLE_MS, FORM_CHECK_MS, FORM_DIRTY_SCRIPT, LIFECYCLE_CHECK_MS, RECENT_TABS_KEPT, createTabManager, discardable, forPressure, lifeOf,
  overBudget, idleToDiscard, pressureLevelOf, recentPages, recentToKeep, type LifeView, type PressureLevel,
} from "./tabManager";

const MIN = 60_000;
const tab = (id: string, lastActive: number, extra: Partial<Tab> = {}): Tab =>
  ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive, ...extra });

/** A view over `tabs` where the ids in `open` have a page; mutable so a test can change it between decisions. */
function makeView(list: Tab[], activeId: string, open: string[] = list.map((t) => t.id)) {
  const state = { tabs: { tabs: list, groups: [], activeId, rev: 0 } as TabsState, open: new Set(open), hostVisits: new Map<string, string>(), audible: new Set<string>(), protect: new Set<string>() };
  const view = (): LifeView => ({
    tabs: state.tabs, hasPage: (id) => state.open.has(id), hostVisit: (id: string) => state.hostVisits.get(id), audible: state.audible, protect: (t) => state.protect.has(t.id),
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

describe("a private tab in the background", () => {
  // Its cookies are only in its open page: asleep, the person is signed out of the site they opened it for.
  it("keeps its page through the budget, an idle hour and a memory warning, and gives it back when memory runs out", () => {
    const list = [tab("secret", 0, { private: true }), tab("plain", 1), tab("other", 2), tab("front", 90 * MIN)];
    for (const openIds of [undefined, new Set(list.map((t) => t.id))]) {
      const { view } = makeView(list, "front");
      const v = { ...view(), ...(openIds ? { openIds } : {}) };
      expect(overBudget(v, 1)).toEqual(["plain", "other"]);
      expect(overBudget(v, 3)).toEqual(["plain"]);
      expect(idleToDiscard(v, 90 * MIN, 30)).toEqual(["plain", "other"]);
      expect(forPressure(v, "warning", 90 * MIN)).toEqual(["plain"]);
      expect(forPressure(v, "critical", 90 * MIN)).toEqual(["secret", "plain", "other"]);
      for (const r of ["idle", "budget", "warning"] as const) expect(discardable(list[0] as Tab, v, r)).toBe(false);
      expect(discardable(list[0] as Tab, v, "critical")).toBe(true);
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
  it("keeps four recently cycled tabs on warnings but still releases older pages", () => {
    const { view } = makeView([tab("a", 2 * MIN), tab("b", MIN + 1), tab("c", MIN + 2), tab("d", MIN + 3), tab("old", MIN)], "a");
    expect(forPressure(view(), "warning", 2 * MIN)).toEqual(["old"]);
    expect(forPressure(view(), "critical", 2 * MIN)).toEqual(["old", "b", "c", "d"]);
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

it("allows an untouched single select to sleep and protects a changed selection", () => {
  const select = document.createElement("select");
  select.innerHTML = "<option>A</option><option>B</option>";
  document.body.append(select);
  try {
    const dirty = new Function(`return ${FORM_DIRTY_SCRIPT}`);
    select.selectedIndex = 0;
    expect(dirty()).toBe(false);
    select.selectedIndex = 1;
    expect(dirty()).toBe(true);
    select.options[1].setAttribute("selected", "");
    expect(dirty()).toBe(false);
    select.selectedIndex = 0;
    expect(dirty()).toBe(true);
  } finally { select.remove(); }
});

it("keeps a page with a selected upload even when its other inputs are untouched", () => {
  const input = document.createElement("input");
  input.type = "file";
  document.body.append(input);
  try {
    const dirty = new Function(`return ${FORM_DIRTY_SCRIPT}`);
    expect(dirty()).toBe(false);
    Object.defineProperty(input, "files", { value: [new File(["draft"], "draft.txt")] });
    expect(dirty()).toBe(true);
  } finally { input.remove(); }
});

it("protects an editable draft after the person moves focus away", () => {
  const draft = document.createElement("div");
  draft.setAttribute("contenteditable", "true");
  const outside = document.createElement("button");
  document.body.append(draft, outside);
  try {
    const dirty = new Function(`return ${FORM_DIRTY_SCRIPT}`);
    outside.focus();
    expect(document.activeElement).toBe(outside);
    expect(dirty()).toBe(false);
    draft.textContent = "An unsent draft";
    expect(dirty()).toBe(true);
    draft.setAttribute("contenteditable", "false");
    expect(dirty()).toBe(false);
  } finally { draft.remove(); outside.remove(); }
});

describe("createTabManager", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  /** `pad` adds that many newer open tabs: the ten most recent background pages are kept, so tests about older tabs need them. */
  function setup(opts: { max?: number; minutes?: number; pad?: number; dirty?: (id: string) => Promise<boolean | undefined> } = {}) {
    const now = 100 * MIN;
    const padding = Array.from({ length: opts.pad ?? 0 }, (_, i) => tab(`p${i}`, now - 1));
    const v = makeView([tab("a", now), tab("b", now - 40 * MIN), tab("c", now - 20 * MIN), tab("d", now - 1 * MIN), ...padding], "a");
    let emit: ((l: PressureLevel) => void) | undefined;
    const off = vi.fn();
    const discard = vi.fn(async (id: string, stillAllowed: () => boolean) => { if (stillAllowed()) v.state.open.delete(id); });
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

  it("tries the next oldest clean page and stops at the budget, leaving no probe timers", async () => {
    const dirty = vi.fn(async (id: string) => id === "b");
    const { m, v } = setup({ max: 13, pad: 10, dirty });
    const timers = vi.getTimerCount();
    expect(await m.run("budget")).toEqual(["c"]);
    expect([...v.state.open].filter((id) => !id.startsWith("p"))).toEqual(["a", "b", "d"]);
    expect(dirty.mock.calls.flat()).toEqual(["b", "c"]);
    expect(vi.getTimerCount()).toBe(timers);
    m.stop();
  });

  it("plans a large session once and never probes the thousands of unopened tabs", async () => {
    const list = Array.from({ length: 4096 }, (_, i) => tab(String(i), i));
    const { view, state } = makeView(list, "0", list.slice(0, 128).map((t) => t.id));
    const protect = vi.fn(() => false);
    const dirty = vi.fn(async () => false);
    const m = createTabManager({
      view: () => ({ ...view(), protect }), settings: () => ({ maxLiveTabs: 8, sleepAfterMinutes: 0 }),
      discard: async (id) => { state.open.delete(id); }, formDirty: dirty,
    });
    expect(await m.run("budget")).toHaveLength(120);
    expect(state.open.size).toBe(8);
    expect(dirty).toHaveBeenCalledTimes(120);
    expect(protect.mock.calls.length).toBeLessThan(4 * 128);
    m.stop();
  });

  it("does not count a failed close toward the budget", async () => {
    const { m, discard } = setup({ max: 13, pad: 10 });
    discard.mockRejectedValueOnce(new Error("busy"));
    expect(await m.run("budget")).toEqual(["c"]);
    m.stop();
  });

  it.each(["stop", "close", "disable"])("rechecks a pending budget decision after %s", async (change) => {
    let release: (dirty: boolean) => void = () => {};
    const opts = { max: 3, dirty: () => new Promise<boolean>((resolve) => { release = resolve; }) };
    const { m, v, discard } = setup(opts);
    const run = m.run("budget");
    await vi.advanceTimersByTimeAsync(0);
    if (change === "stop") m.stop();
    if (change === "close") v.state.open.delete("d");
    if (change === "disable") opts.max = 0;
    release(false);
    expect(await run).toEqual([]);
    expect(discard).not.toHaveBeenCalled();
    m.stop();
  });

  it.each([0, 60])("honors the current idle sleep delay (%i minutes) after a pending form check", async minutes => {
    let reply!: (dirty: boolean) => void;
    const opts = { minutes: 30, pad: 10, dirty: vi.fn(() => new Promise<boolean>((resolve) => { reply = resolve; })) };
    const { m, v, discard } = setup(opts);
    const run = m.run("idle");
    await vi.advanceTimersByTimeAsync(0);
    expect(opts.dirty).toHaveBeenCalledExactlyOnceWith("b");
    opts.minutes = minutes;
    reply(false);
    expect(await run).toEqual([]);
    expect(discard).not.toHaveBeenCalled();
    expect(v.state.open.has("b")).toBe(true);
    m.stop();
  });

  it("honors a longer idle sleep delay while recording the page's scroll position", async () => {
    const opts = { minutes: 30, pad: 10, dirty: async () => false };
    const { m, v, discard } = setup(opts);
    let recorded!: () => void;
    discard.mockImplementationOnce(async (id, stillAllowed) => {
      await new Promise<void>(resolve => { recorded = resolve; });
      if (stillAllowed()) v.state.open.delete(id);
    });
    const run = m.run("idle");
    await vi.advanceTimersByTimeAsync(0);
    expect(discard).toHaveBeenCalledExactlyOnceWith("b", expect.any(Function));
    opts.minutes = 60;
    recorded();
    expect(await run).toEqual([]);
    expect(v.state.open.has("b")).toBe(true);
    m.stop();
  });

  it("sleeps idle tabs on the periodic check", async () => {
    const { m, discard } = setup({ minutes: 30, pad: 10 });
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

  it("keeps unverified and edited pages even under critical pressure", async () => {
    const dirty = vi.fn((id: string) => id === "b" ? Promise.resolve(true) : new Promise<boolean | undefined>(() => {}));
    const warn = setup({ dirty });
    const pw = warn.m.run("warning");
    await vi.advanceTimersByTimeAsync(FORM_CHECK_MS * 3);
    expect(await pw).toEqual([]);
    warn.m.stop();

    const crit = setup({ dirty });
    const pc = crit.m.run("critical");
    await vi.advanceTimersByTimeAsync(FORM_CHECK_MS * 3);
    expect(await pc).toEqual([]);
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

  it.each([
    ["same host view after a known load", "view1-2"],
    ["replacement host view", "view2-1"],
    ["unchanged host visit", "view1-1"],
  ])("limits a pending clean form answer to its host visit: %s", async (_, after) => {
    let reply!: (clean: boolean) => void;
    const dirty = vi.fn((id: string) => id === "b" ? new Promise<boolean>(resolve => { reply = resolve; }) : Promise.resolve(true));
    const { m, v, discard } = setup({ max: 3, dirty });
    try {
      v.state.hostVisits.set("b", "view1-1");
      const finding = m.run("budget");
      await vi.advanceTimersByTimeAsync(0);
      expect(dirty).toHaveBeenCalledWith("b");
      v.state.hostVisits.set("b", after);
      reply(false);
      const unchanged = after === "view1-1";
      expect(await finding).toEqual(unchanged ? ["b"] : []);
      expect(v.state.open.has("b")).toBe(!unchanged);
      expect(discard).toHaveBeenCalledTimes(unchanged ? 1 : 0);
    } finally { m.stop(); }
  });

  it("keeps a new visit when the existing discard guard runs after the scroll read", async () => {
    const { m, v, discard } = setup({ max: 3, dirty: async (id) => id !== "b" });
    v.state.hostVisits.set("b", "view1-1");
    discard.mockImplementationOnce(async (id, stillAllowed) => {
      await Promise.resolve(); // synthetic delayed scroll capture
      v.state.hostVisits.set(id, "view2-1");
      if (stillAllowed()) v.state.open.delete(id);
    });
    try {
      expect(await m.run("budget")).toEqual([]);
      expect(v.state.open.has("b")).toBe(true);
      expect(discard).toHaveBeenCalledTimes(1);
    } finally { m.stop(); }
  });

  it("skips the periodic check while the document is hidden", async () => {
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { m, discard } = setup({ minutes: 30, pad: 10 });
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

it("protects a blurred image-only rich-text draft without treating an empty editor as dirty", () => {
  const draft = document.createElement("div");
  draft.setAttribute("contenteditable", "true");
  const outside = document.createElement("button");
  document.body.append(draft, outside);
  try {
    const dirty = new Function(`return ${FORM_DIRTY_SCRIPT}`);
    outside.focus();
    expect(document.activeElement).toBe(outside);
    draft.innerHTML = "<p><br></p>";
    expect(dirty()).toBe(false);
    draft.innerHTML = '<p><img alt=""></p>';
    expect(draft.textContent).toBe("");
    expect(dirty()).toBe(true);
    draft.setAttribute("contenteditable", "false");
    expect(dirty()).toBe(false);
  } finally { draft.remove(); outside.remove(); }
});

it("protects changed form inputs inside nested open shadow roots after focus leaves", () => {
  const outer = document.createElement("div");
  const inner = document.createElement("div");
  const draft = document.createElement("textarea");
  draft.defaultValue = "Original";
  outer.attachShadow({ mode: "open" }).append(inner);
  inner.attachShadow({ mode: "open" }).append(draft);
  document.body.append(outer);
  try {
    const dirty = new Function(`return ${FORM_DIRTY_SCRIPT}`);
    expect(dirty()).toBe(false);
    draft.value = "An unsent draft";
    expect(dirty()).toBe(true);
  } finally { outer.remove(); }
});

describe("idle time while the window is hidden", () => {
  it("does not count: only the visible part of the wait ages a tab", () => {
    const { view } = makeView([tab("a", 0), tab("b", 0)], "a");
    expect(idleToDiscard(view(), 30 * MIN, 20)).toEqual(["b"]);
    // 25 of the 30 minutes were spent hidden, so the tab has been idle for 5.
    expect(idleToDiscard(view(), 30 * MIN, 20, (at) => 30 * MIN - at - 25 * MIN)).toEqual([]);
  });
});

/** `n` background tabs t0 (oldest) .. t(n-1) (newest) and an active tab "a", every page open. */
function crowd(n: number, extra: (i: number) => Partial<Tab> = () => ({})) {
  const list = [tab("a", 10_000 * MIN), ...Array.from({ length: n }, (_, i) => tab(`t${i}`, (i + 1) * MIN, extra(i)))];
  return makeView(list, "a");
}

describe("recent tabs guard", () => {
  it("keeps ten", () => { expect(RECENT_TABS_KEPT).toBe(10); });

  describe("recentToKeep", () => {
    it("keeps ten for idle and warning, none for critical", () => {
      expect(recentToKeep("idle", 8)).toBe(10);
      expect(recentToKeep("warning", 0)).toBe(10);
      expect(recentToKeep("critical", 8)).toBe(0);
    });
    it("caps the budget at one below the limit so recency alone can meet it", () => {
      expect(recentToKeep("budget", 8)).toBe(7);
      expect(recentToKeep("budget", 12)).toBe(10);
      expect(recentToKeep("budget", 1)).toBe(0);
      expect(recentToKeep("budget", 0)).toBe(10);
    });
  });

  describe("recentPages", () => {
    it("returns the newest background pages, skipping the active tab, sleeping tabs and tabs without a page", () => {
      const { state, view } = makeView([tab("a", 90), tab("b", 10), tab("c", 40), tab("d", 30, { sleeping: true }), tab("e", 20), tab("f", 50)], "a", ["a", "b", "c", "e", "d"]);
      expect([...recentPages(view(), 2)].sort()).toEqual(["c", "e"]);
      expect([...recentPages(view(), 10)].sort()).toEqual(["b", "c", "e"]);
      state.open.delete("c");
      expect([...recentPages(view(), 2)].sort()).toEqual(["b", "e"]);
    });
    it("is empty for zero or less and breaks ties by list order", () => {
      const { view } = makeView([tab("a", 9), tab("b", 5), tab("c", 5), tab("d", 5)], "a");
      expect(recentPages(view(), 0).size).toBe(0);
      expect(recentPages(view(), -1).size).toBe(0);
      expect([...recentPages(view(), 2)]).toEqual(["b", "c"]);
    });
    it("gives the same answer through the live id list", () => {
      const { view } = makeView([tab("a", 9), tab("b", 5), tab("c", 7), tab("d", 6), tab("e", 1)], "a");
      const withIds = { ...view(), openIds: ["e", "d", "c", "b", "a"] };
      expect([...recentPages(withIds, 3)].sort()).toEqual(["b", "c", "d"]);
    });
  });

  describe("discardable", () => {
    it("refuses a tab that is among the recent pages and allows an older one", () => {
      const { state, view } = crowd(12);
      const t = (id: string) => state.tabs.tabs.find((x) => x.id === id) as Tab;
      expect(discardable(t("t11"), view(), "idle", 10)).toBe(false);
      expect(discardable(t("t2"), view(), "idle", 10)).toBe(false);
      expect(discardable(t("t1"), view(), "idle", 10)).toBe(true);
      expect(discardable(t("t11"), view(), "idle")).toBe(true);
    });
  });

  describe("idleToDiscard", () => {
    it("skips the ten most recently used idle tabs and sleeps the older ones", () => {
      const { view } = crowd(12);
      expect(idleToDiscard(view(), 1000 * MIN, 3, undefined, 10).sort()).toEqual(["t0", "t1"]);
      expect(idleToDiscard(view(), 1000 * MIN, 3).length).toBe(12);
    });
    it("does not let a sleeping tab use up one of the ten", () => {
      const { view } = crowd(12, (i) => (i === 11 ? { sleeping: true } : {}));
      expect(idleToDiscard(view(), 1000 * MIN, 3, undefined, 10)).toEqual(["t0"]);
    });
  });

  describe("overBudget", () => {
    it("with the default eight and twelve live pages, protects the seven newest", () => {
      const { view } = crowd(11);
      const out = overBudget(view(), 8, true, recentToKeep("budget", 8));
      expect(out.sort()).toEqual(["t0", "t1", "t2", "t3"]);
    });
    it("with a cap of one keeps nothing and still reaches the cap", () => {
      const { view } = crowd(3);
      expect(overBudget(view(), 1, false, recentToKeep("budget", 1)).sort()).toEqual(["t0", "t1", "t2"]);
    });
  });

  describe("forPressure", () => {
    it("protects the recent ten at warning and releases them at critical", () => {
      const { view } = crowd(12);
      expect(forPressure(view(), "warning", 100_000 * MIN, 10).sort()).toEqual(["t0"]);
      expect(forPressure(view(), "critical", 100_000 * MIN, 10).length).toBe(12);
    });
  });

  describe("createTabManager", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    function setup(n: number, settings: { maxLiveTabs: number; sleepAfterMinutes: number }) {
      const v = crowd(n);
      const discard = vi.fn(async (id: string, stillAllowed: () => boolean) => { if (stillAllowed()) v.state.open.delete(id); });
      const m = createTabManager({ view: v.view, settings: () => settings, discard, refreshAudio: async () => {}, now: () => 1000 * MIN });
      return { m, v, discard };
    }

    it("an idle run leaves the ten newest tabs open and sleeps an older idle one", async () => {
      const { m, discard } = setup(12, { maxLiveTabs: 0, sleepAfterMinutes: 3 });
      expect((await m.run("idle")).sort()).toEqual(["t0", "t1"]);
      expect(discard).toHaveBeenCalledTimes(2);
      m.stop();
    });
    it("a budget run still gets down to the cap when the cap is below ten", async () => {
      const { m, v } = setup(11, { maxLiveTabs: 8, sleepAfterMinutes: 0 });
      expect((await m.run("budget")).sort()).toEqual(["t0", "t1", "t2", "t3"]);
      expect(v.state.open.size).toBe(8);
      m.stop();
    });
    it("critical pressure overrides the guard", async () => {
      const { m, v } = setup(12, { maxLiveTabs: 0, sleepAfterMinutes: 0 });
      expect((await m.run("critical")).length).toBe(12);
      expect([...v.state.open]).toEqual(["a"]);
      m.stop();
    });
    it("warning pressure keeps the ten newest", async () => {
      const { m } = setup(12, { maxLiveTabs: 0, sleepAfterMinutes: 0 });
      expect(await m.run("warning")).toEqual(["t0"]);
      m.stop();
    });
  });
});
