// @vitest-environment happy-dom
// How the bars sit: what is read back, names, what a window has room for, and the memory for each size of window (bars.ts, barsModel.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { barHold, barPeek, barsNow, calm, deleteBars, keepBars, keptBars, keptNow, peekBar, REST_MS, resetBarsForTest, setBars, toggleCalm, topHidden, wireBars } from "./bars";
import { BARS_KEY, fitSide, KEPT_MAX, nameTrouble, parseBars, sameBars, suggestBarName, type KeptBars } from "./barsModel";
import { layout, sidebarCollapsed, sidebarHidden, sidebarSheet, toasts, winW } from "./store";
import { exitSkin } from "./stageMode";

const kept = (name: string, o: Partial<KeptBars> = {}): KeptBars => ({ id: name, name, side: "full", top: "full", width: 274, ...o });
const wide = (w: number) => { winW.value = w; vi.advanceTimersByTime(REST_MS + 10); };

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1440; sidebarHidden.value = false; sidebarCollapsed.value = false; sidebarSheet.value = false;
  resetBarsForTest(); wireBars();
});
afterEach(() => { exitSkin(); resetBarsForTest(); toasts.value = []; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("what was stored", () => {
  it("is read without what is not an arrangement", () => {
    const v = parseBars(JSON.stringify({ top: "sideways", kept: [kept("One"), { id: "x", name: "Bad", side: "up", top: "full" }, kept("  "), kept("One")], sizes: { small: kept("s", { width: 9000 }), huge: kept("h") } }));
    expect(v.top).toBe("full");
    expect(v.kept.map((k) => k.name)).toEqual(["One"]);
    expect(v.sizes).toEqual({ small: { side: "full", top: "full", width: 320 } });
    expect(parseBars("{")).toEqual(parseBars(null));
  });
  it("counts a width only while the sidebar is full", () => {
    expect(sameBars(kept("a", { side: "rail", width: 200 }), kept("b", { side: "rail", width: 300 }))).toBe(true);
    expect(sameBars(kept("a", { width: 200 }), kept("b", { width: 300 }))).toBe(false);
  });
});

it("names are Mini's to refuse: empty, taken, or one of its own", () => {
  expect(nameTrouble("  ", [])).toBeTruthy();
  expect(nameTrouble("reading", [kept("Reading")])).toBeTruthy();
  expect(nameTrouble("Reading", [kept("Reading")], "Reading")).toBeNull();
  expect(nameTrouble("both bars", [])).toBeTruthy();
  expect(suggestBarName(kept("x", { side: "rail", top: "slim" }), [kept("My slim")])).toBe("My slim 2");
});

it("a window shows what it has room for", () => {
  expect([fitSide("full", 1440), fitSide("full", 960), fitSide("rail", 960), fitSide("rail", 700)]).toEqual(["full", "hidden", "rail", "hidden"]);
});

describe("choosing", () => {
  it("puts both bars so, and hides the top one until it is asked for", () => {
    setBars({ side: "hidden", top: "hidden" });
    expect(barsNow.value).toMatchObject({ side: "hidden", top: "hidden" });
    expect(topHidden.value).toBe(true);
    peekBar("pointer");
    expect(barPeek.value).toBe("pointer");
  });
  it("a hidden bar comes back while something in it needs the person", () => {
    setBars({ top: "hidden" }); peekBar("keys");
    barHold.value = "needs";
    expect(topHidden.value).toBe(false);
    expect(barPeek.value).toBeNull();
    barHold.value = null;
    expect(topHidden.value).toBe(true);
  });
  it("keeps one under a name, knows it again, and brings a deleted one back with Undo", () => {
    setBars({ side: "rail", top: "slim" });
    expect(keepBars("Reading").ok).toBe(true);
    expect(keepBars("reading").ok).toBe(false);
    expect(keptNow.value?.name).toBe("Reading");
    deleteBars(keptBars.value[0]?.id ?? "");
    expect(keptBars.value).toEqual([]);
    toasts.value.at(-1)?.onAction?.();
    expect(keptBars.value.map((k) => k.name)).toEqual(["Reading"]);
  });
  it("keeps no more than its limit", () => {
    for (let n = 0; n < KEPT_MAX; n++) keepBars(`Kept ${n}`);
    expect(keepBars("One more").ok).toBe(false);
  });
});

describe("each size of window", () => {
  it("has its own, and is as it was on the way back", () => {
    wide(960); setBars({ side: "rail", top: "slim" });
    expect(barsNow.value).toMatchObject({ side: "rail", top: "slim" });
    wide(1440);
    expect(barsNow.value).toMatchObject({ side: "full", top: "full" });
    wide(960);
    expect(barsNow.value).toMatchObject({ side: "rail", top: "slim" });
  });
  it("is not decided by a size a drag only passes", () => {
    setBars({ top: "hidden" });
    winW.value = 960; vi.advanceTimersByTime(REST_MS / 2); winW.value = 1440; vi.advanceTimersByTime(REST_MS + 10);
    expect(barsNow.value).toMatchObject({ side: "full", top: "hidden" });
    expect(Object.keys(parseBars(localStorage.getItem(BARS_KEY)).sizes)).toEqual(["medium"]);
  });
  it("leaves the sidebar somebody opened over the page before the window rested, where there is no other", () => {
    wide(960); wide(1440);
    expect(parseBars(localStorage.getItem(BARS_KEY)).sizes.small?.side).toBe("hidden");
    winW.value = 960; vi.advanceTimersByTime(REST_MS / 2);
    sidebarSheet.value = true; vi.advanceTimersByTime(REST_MS + 10);
    expect(sidebarSheet.value).toBe(true);
    // Back where the sidebar is beside the page, there is nothing over it.
    wide(1440);
    expect(sidebarSheet.value).toBe(false);
  });
});

it("the calm view takes both away and gives them back as they were", () => {
  layout.value = { mode: 1, items: [{ id: "a", appId: "notes", viewId: "main", slot: "pane" }] };
  setBars({ side: "rail", top: "slim" });
  toggleCalm(); expect(calm.value).toBe(true);
  toggleCalm(); expect(calm.value).toBe(false);
  expect(barsNow.value).toMatchObject({ side: "rail", top: "slim" });
});
