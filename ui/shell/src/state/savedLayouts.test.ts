// @vitest-environment happy-dom
// Split & pane arrangements and saved layouts (state/savedLayouts.ts): the pure shapes first, then the store's actions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columns, dockOf, sidePanelOf, type ShellLayout, type ViewItem } from "./layout";
import {
  ARRANGEMENT_PRESETS, MAX_SAVED_LAYOUTS, SAVED_LAYOUTS_KEY, applyArrangement, applySavedLayout, arrangeLayout, bundleLayout, captureLayout, deleteSavedLayout, matchArrangement,
  matchesSaved, normalizeWeights, parseSavedLayout, parseSavedLayouts, pinnedLayouts, presetById, renameSavedLayout, saveCurrentLayout, savedLayoutFor, savedLayouts, shapeLabel,
  suggestName, togglePinLayout, updateSavedLayout, type ArrangeEnv, type BundleEnv, type SavedLayout,
} from "./savedLayouts";
import { apps, layout, toasts, winW } from "./store";

const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const env: ArrangeEnv = { maxCols: 3, canDock: () => true };
const sizes = (l: ShellLayout) => columns(l).map((c) => c.size);
const preset = (id: string) => presetById(id)!;

describe("arrangement presets", () => {
  it("offers the eight split & pane arrangements", () => {
    expect(ARRANGEMENT_PRESETS.map((p) => p.id)).toEqual(["solo", "split-even", "split-focus-left", "split-focus-right", "triple-even", "triple-center", "main-dock", "split-dock"]);
    expect(ARRANGEMENT_PRESETS.map((p) => p.short)).toEqual(["One", "Halves", "Wide left", "Wide right", "Thirds", "Wide middle", "One + below", "Two + below"]);
    for (const p of ARRANGEMENT_PRESETS) expect(p.weights).toHaveLength(p.mode);
  });

  it("sets the ratios of the columns on screen", () => {
    const two: ShellLayout = { mode: 2, items: [v("a"), v("b")] };
    expect(sizes(arrangeLayout(two, preset("split-focus-left"), env).layout)).toEqual([2, 1]);
    expect(sizes(arrangeLayout(two, preset("split-focus-right"), env).layout)).toEqual([1, 2]);
    // Even shapes leave sizes unset: the grid shares the row equally and a double-click reset stays a no-op.
    expect(sizes(arrangeLayout({ mode: 2, items: [v("a", "a", "pane", { size: 3 }), v("b")] }, preset("split-even"), env).layout)).toEqual([undefined, undefined]);
  });

  it("grows the split, leaving the new columns empty, and closes columns that no longer fit", () => {
    const one: ShellLayout = { mode: 1, items: [v("a")] };
    const r = arrangeLayout(one, preset("triple-center"), env);
    expect(r.layout.mode).toBe(3);
    expect(r.closed).toEqual([]);
    const three: ShellLayout = { mode: 3, items: [v("a"), v("b"), v("c")] };
    const solo = arrangeLayout(three, preset("solo"), env);
    expect(solo.layout.mode).toBe(1);
    expect(solo.closed.map((i) => i.id)).toEqual(["b", "c"]);
  });

  it("is clamped to the columns the window has room for", () => {
    const r = arrangeLayout({ mode: 1, items: [v("a")] }, preset("triple-even"), { ...env, maxCols: 2 });
    expect(r.layout.mode).toBe(2);
  });

  it("moves a column on its way out into the dock instead of closing it", () => {
    const two: ShellLayout = { mode: 2, items: [v("a"), v("b")] };
    const r = arrangeLayout(two, preset("main-dock"), env);
    expect(r.closed).toEqual([]);
    expect(r.layout.mode).toBe(1);
    expect(dockOf(r.layout)?.id).toBe("b");
    expect(r.layout.dockSpan).toBe("all");
    // A view that may not be docked is closed as usual.
    const no = arrangeLayout(two, preset("main-dock"), { ...env, canDock: () => false });
    expect(no.closed.map((i) => i.id)).toEqual(["b"]);
    expect(dockOf(no.layout)).toBeUndefined();
  });

  it("spans an existing dock under every column", () => {
    const l: ShellLayout = { mode: 1, items: [v("a"), v("b"), v("d", "d", "dock")] };
    const r = arrangeLayout(l, preset("split-dock"), env);
    expect(r.layout.mode).toBe(2);
    expect(r.layout.dockSpan).toBe("all");
    expect(dockOf(r.layout)?.id).toBe("d");
  });

  it("recognises the arrangement on screen", () => {
    expect(matchArrangement({ mode: 1, items: [v("a")] }, 3)).toBe("solo");
    expect(matchArrangement({ mode: 2, items: [v("a", "a", "pane", { size: 800 }), v("b", "b", "pane", { size: 400 })] }, 3)).toBe("split-focus-left");
    expect(matchArrangement({ mode: 3, items: [v("a", "a", "pane", { size: 1 }), v("b", "b", "pane", { size: 2 }), v("c", "c", "pane", { size: 1 })] }, 3)).toBe("triple-center");
    expect(matchArrangement({ mode: 2, items: [v("a"), v("b"), v("d", "d", "dock")], dockSpan: "all" }, 3)).toBe("split-dock");
    // Under the first column only, it is not "Split + bottom dock".
    expect(matchArrangement({ mode: 2, items: [v("a"), v("b"), v("d", "d", "dock")] }, 3)).toBeNull();
    expect(matchArrangement({ mode: 2, items: [v("a", "a", "pane", { size: 3 }), v("b", "b", "pane", { size: 1 })] }, 3)).toBeNull();
    // Three columns in a window with room for one show one column.
    expect(matchArrangement({ mode: 3, items: [v("a"), v("b"), v("c")] }, 1)).toBe("solo");
  });

  it("describes shapes", () => {
    expect(shapeLabel({ mode: 1, weights: [1] })).toBe("One view");
    expect(shapeLabel({ mode: 2, weights: [2, 1] })).toBe("67/33");
    expect(shapeLabel({ mode: 3, weights: [1, 2, 1], dock: {} })).toBe("25/50/25 + Dock");
    expect(normalizeWeights([800, 400])).toEqual([1.333, 0.667]);
    expect(normalizeWeights([])).toEqual([]);
  });
});

describe("capturing and applying saved layouts", () => {
  const scene: ShellLayout = {
    mode: 2, dockSpan: "all",
    items: [v("a", "agent", "pane", { size: 2, params: { thread: "t1" } }), v("n", "notes", "pane", { size: 1 }), v("t", "term", "dock", { size: 260 }), v("s", "files", "sidebar-panel")],
  };
  const capture = (includeApps: boolean, l = scene) => captureLayout(l, 3, { id: "L1", name: "  Agent  +  Notes ", kind: includeApps ? "bundle" : "structure", pinned: true, now: 5 });
  let n = 0;
  const benv = (over: Partial<BundleEnv> = {}): BundleEnv => ({ ...env, available: () => true, reuse: () => undefined, makeId: () => `new${++n}`, ...over });
  beforeEach(() => { n = 0; });

  it("keeps the shape alone, or the shape and its views", () => {
    const s = capture(false);
    expect(s).toEqual({ id: "L1", name: "Agent + Notes", kind: "structure", pinned: true, mode: 2, weights: [1.333, 0.667], dock: { size: 260, span: "all" }, createdAt: 5, updatedAt: 5 });
    const b = capture(true);
    expect(b.kind).toBe("bundle");
    expect(b.panes).toEqual([{ col: 0, appId: "agent", viewId: "main", size: 1.333, params: { thread: "t1" } }, { col: 1, appId: "notes", viewId: "main", size: 0.667 }]);
    expect(b.dock).toEqual({ size: 260, span: "all", appId: "term", viewId: "main" });
    expect(b.sidePanel).toEqual({ appId: "files", viewId: "main" });
  });

  it("applies a structure's shape to the views open now", () => {
    const s = capture(false);
    const now: ShellLayout = { mode: 1, items: [v("x"), v("y"), v("z", "z", "dock", { size: 150 })] };
    const r = savedLayoutFor(now, s, benv());
    expect(r.layout.mode).toBe(2);
    expect(sizes(r.layout)).toEqual([1.333, 0.667]);
    expect(dockOf(r.layout)?.size).toBe(260);
    expect(r.layout.dockSpan).toBe("all");
    expect(matchesSaved(r.layout, s, 3)).toBe(true);
  });

  it("reuses views already open so their frames do not reload, and closes the rest", () => {
    const b = capture(true);
    const now: ShellLayout = { mode: 3, items: [v("old-notes", "notes"), v("other", "browser"), v("old-agent", "agent", "pane", { params: { thread: "live" } })] };
    const r = bundleLayout(now, b, benv());
    expect(columns(r.layout).map((c) => [c.id, c.appId])).toEqual([["old-agent", "agent"], ["old-notes", "notes"]]);
    // An open view keeps its own params (it is not reloaded); a new one gets the saved ones.
    expect(columns(r.layout)[0]!.params).toEqual({ thread: "live" });
    expect(dockOf(r.layout)).toMatchObject({ id: "new1", appId: "term", size: 260 });
    expect(sidePanelOf(r.layout)).toMatchObject({ id: "new2", appId: "files" });
    expect(r.closed.map((i) => i.id)).toEqual(["other"]);
    expect(r.focus).toBe("old-agent");
    expect(r.layout.mode).toBe(2);
    expect(r.layout.dockSpan).toBe("all");
    expect(matchesSaved(r.layout, b, 3)).toBe(true);
  });

  it("takes a parked frame of the same view before making a new one", () => {
    const r = bundleLayout({ mode: 1, items: [] }, capture(true), benv({ reuse: (appId) => (appId === "notes" ? "parked-notes" : undefined) }));
    expect(columns(r.layout).map((c) => c.id)).toEqual(["new1", "parked-notes"]);
  });

  it("skips apps that are not installed, keeping each remaining view in its column", () => {
    const r = bundleLayout({ mode: 1, items: [v("keep", "files", "sidebar-panel")] }, capture(true), benv({ available: (appId) => appId !== "agent" && appId !== "files" }));
    expect(r.skipped).toEqual(["agent", "files"]);
    const cols = columns(r.layout);
    expect(cols.map((c) => [c.appId, c.col])).toEqual([["notes", 1]]);
    // The bundle's sidebar panel is unavailable: the one that was open stays.
    expect(sidePanelOf(r.layout)?.id).toBe("keep");
  });

  it("changes nothing when none of its views can be opened", () => {
    const now: ShellLayout = { mode: 1, items: [v("x")] };
    const r = bundleLayout(now, capture(true), benv({ available: () => false }));
    expect(r.layout).toBe(now);
    expect(r.closed).toEqual([]);
  });

  it("drops columns the window has no room for", () => {
    const r = bundleLayout({ mode: 1, items: [] }, capture(true), benv({ maxCols: 1 }));
    expect(columns(r.layout).map((c) => c.appId)).toEqual(["agent"]);
    expect(r.layout.mode).toBe(1);
  });

  it("names a layout after its apps, or after its shape", () => {
    const title = (i: ViewItem) => i.appId[0]!.toUpperCase() + i.appId.slice(1);
    expect(suggestName(scene, 3, title, true)).toBe("Agent + Notes + Term");
    expect(suggestName(scene, 3, title, true, ["agent + notes + term"])).toBe("Agent + Notes + Term 2");
    expect(suggestName(scene, 3, title, false)).toBe("Focus 67/33 + Dock");
    expect(suggestName({ mode: 2, items: [v("a"), v("b")] }, 3, title, false)).toBe("Split 50/50");
    expect(suggestName({ mode: 1, items: [] }, 3, title, true)).toBe("One view");
  });
});

describe("what is read back from storage", () => {
  const good = { id: "x", name: "Work", kind: "bundle", pinned: true, mode: 2, weights: [2, 1], panes: [{ col: 0, appId: "a", viewId: "main" }, { col: 1, appId: "b", viewId: "main", size: 0.5 }], createdAt: 1, updatedAt: 2 };

  it("keeps valid layouts and normalises their weights", () => {
    expect(parseSavedLayout(good)).toMatchObject({ id: "x", kind: "bundle", weights: [1.333, 0.667], panes: [{ col: 0 }, { col: 1, size: 0.5 }] });
  });

  it("rejects or repairs anything else", () => {
    for (const bad of [null, 1, "x", [], { ...good, id: "" }, { ...good, name: "   " }, { ...good, kind: "scene" }, { ...good, mode: 4 }, { ...good, panes: [] }]) expect(parseSavedLayout(bad)).toBeNull();
    // Wrong weights fall back to even columns; panes outside the columns, duplicated or malformed are dropped.
    const fixed = parseSavedLayout({ ...good, weights: [1, -1], panes: [{ col: 0, appId: "a", viewId: "main" }, { col: 0, appId: "c", viewId: "main" }, { col: 5, appId: "d", viewId: "main" }, { col: 1, appId: "", viewId: "main" }] });
    expect(fixed?.weights).toEqual([1, 1]);
    expect(fixed?.panes?.map((p) => p.appId)).toEqual(["a"]);
    // A structure keeps no views; huge or unserialisable params are not kept.
    expect(parseSavedLayout({ ...good, kind: "structure" })?.panes).toBeUndefined();
    const big = parseSavedLayout({ ...good, panes: [{ col: 0, appId: "a", viewId: "main", params: { s: "x".repeat(5000) } }] });
    expect(big?.panes?.[0]?.params).toBeUndefined();
    expect(parseSavedLayout({ ...good, name: "n".repeat(90) })?.name).toHaveLength(60);
    expect(parseSavedLayout({ ...good, dock: { size: 1e9, span: "sideways" } })?.dock).toEqual({ size: 4000, span: "first" });
  });

  it("keeps unique ids and a bounded list", () => {
    expect(parseSavedLayouts("nope")).toEqual([]);
    expect(parseSavedLayouts([good, good, { ...good, id: "y" }]).map((s) => s.id)).toEqual(["x", "y"]);
    expect(parseSavedLayouts(Array.from({ length: MAX_SAVED_LAYOUTS + 5 }, (_, k) => ({ ...good, id: `i${k}` })))).toHaveLength(MAX_SAVED_LAYOUTS);
  });
});

describe("the store's saved layouts", () => {
  const app = (id: string, name: string, slots = ["pane", "dock", "sidebar-panel"]) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots }] } }) as never;
  beforeEach(() => {
    localStorage.clear();
    savedLayouts.value = [];
    toasts.value = [];
    winW.value = 1400;
    apps.value = [app("agent", "Agent"), app("notes", "Notes"), app("term", "Terminal")];
  });
  afterEach(() => { layout.value = { mode: 1, items: [] }; apps.value = []; savedLayouts.value = []; localStorage.clear(); vi.restoreAllMocks(); });

  it("applies an arrangement preset to what is open", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    expect(applyArrangement("split-focus-right")).toBe(true);
    expect(sizes(layout.value)).toEqual([1, 2]);
    winW.value = 1150; // room for two columns
    expect(applyArrangement("triple-even")).toBe(false);
    expect(layout.value.mode).toBe(2);
  });

  it("saves, persists, pins, renames, updates and deletes", () => {
    layout.value = { mode: 2, items: [v("a", "agent", "pane", { size: 2 }), v("n", "notes", "pane", { size: 1 })] };
    const s = saveCurrentLayout({ pinned: true });
    expect(s).toMatchObject({ name: "Agent + Notes", kind: "bundle", pinned: true, mode: 2 });
    expect(JSON.parse(localStorage.getItem(SAVED_LAYOUTS_KEY)!)).toHaveLength(1);
    expect(pinnedLayouts.value.map((x) => x.id)).toEqual([s.id]);
    const shape = saveCurrentLayout({ includeApps: false });
    expect(shape).toMatchObject({ kind: "structure", name: "Focus 67/33" });
    expect(savedLayouts.value.map((x) => x.id)).toEqual([shape.id, s.id]);

    expect(togglePinLayout(s.id)).toBe(true);
    expect(pinnedLayouts.value).toEqual([]);
    expect(renameSavedLayout(s.id, "  Deep work ")).toBe(true);
    expect(renameSavedLayout(s.id, "   ")).toBe(false);
    expect(savedLayouts.value.find((x) => x.id === s.id)!.name).toBe("Deep work");

    layout.value = { mode: 1, items: [v("t", "term")] };
    expect(updateSavedLayout(s.id)).toBe(true);
    const upd = savedLayouts.value.find((x) => x.id === s.id)!;
    expect(upd).toMatchObject({ name: "Deep work", kind: "bundle", mode: 1, panes: [{ appId: "term" }], createdAt: s.createdAt });
    expect(deleteSavedLayout(s.id)).toBe(true);
    expect(deleteSavedLayout(s.id)).toBe(false);
    expect(parseSavedLayouts(JSON.parse(localStorage.getItem(SAVED_LAYOUTS_KEY)!)).map((x) => x.id)).toEqual([shape.id]);
  });

  it("brings a bundle back in one step and says which apps were skipped", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const s = saveCurrentLayout();
    layout.value = { mode: 1, items: [v("t", "term")] };
    apps.value = [app("agent", "Agent"), app("term", "Terminal")]; // Notes was uninstalled
    expect(applySavedLayout(s.id)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["agent"]);
    // One toast says it applied and names the app it skipped (SHL-15), with Undo.
    expect(toasts.value.at(-1)?.text).toBe("Applied “Agent + Notes”. Notes isn’t installed here, so it was skipped.");
    expect(toasts.value.at(-1)?.action).toBe("Undo");
    expect(applySavedLayout("missing")).toBe(false);
  });

  it("follows another window's changes to the saved list", () => {
    const stored: SavedLayout[] = [{ id: "w2", name: "From the other window", kind: "structure", pinned: true, mode: 2, weights: [1, 1], createdAt: 1, updatedAt: 1 }];
    localStorage.setItem(SAVED_LAYOUTS_KEY, JSON.stringify(stored));
    window.dispatchEvent(new StorageEvent("storage", { key: SAVED_LAYOUTS_KEY }));
    expect(savedLayouts.value.map((s) => s.id)).toEqual(["w2"]);
    expect(pinnedLayouts.value).toHaveLength(1);
  });
});
