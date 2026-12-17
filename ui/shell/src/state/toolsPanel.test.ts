import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clampToolsWidth, hideSidePanels, isToolsSide, showSidePanels, sidesHidden, toolsPlacement,
  TOOLS_DEFAULT_W, TOOLS_MAX_W, TOOLS_MIN_W, TOOLS_MIN_WINDOW, TOOLS_STAGE_MIN,
  type PlacementInput, type SidesState,
} from "./toolsPanel";

const roomy: PlacementInput = { side: "right", open: true, shell: true, fullStage: true, phone: false, runtimeWindow: false, winW: 1440 };
const place = (over: Partial<PlacementInput>) => toolsPlacement({ ...roomy, ...over });

describe("toolsPlacement", () => {
  it("draws the panel on the right when it is open and there is room", () => {
    expect(place({})).toBe("right");
  });

  it("is collapsed on the right when it is closed", () => {
    expect(place({ open: false })).toBe("collapsed");
  });

  it("stays in the sidebar when the side is left, whatever else is true", () => {
    for (const open of [true, false]) for (const fullStage of [true, false]) for (const shell of [true, false])
      for (const phone of [true, false]) for (const runtimeWindow of [true, false]) for (const winW of [0, 320, TOOLS_MIN_WINDOW, 4000])
        expect(place({ side: "left", open, fullStage, shell, phone, runtimeWindow, winW })).toBe("left");
  });

  it("falls back to the sidebar in a narrow window", () => {
    expect(place({ winW: TOOLS_MIN_WINDOW - 1 })).toBe("left");
    expect(place({ winW: 320 })).toBe("left");
    expect(place({ winW: 0 })).toBe("left");
    expect(place({ winW: TOOLS_MIN_WINDOW - 1, open: false })).toBe("left");
  });

  it("has room exactly at the smallest window width", () => {
    expect(place({ winW: TOOLS_MIN_WINDOW })).toBe("right");
    expect(place({ winW: TOOLS_MIN_WINDOW, open: false })).toBe("collapsed");
    expect(place({ winW: TOOLS_MIN_WINDOW - 0.5 })).toBe("left");
    expect(place({ winW: TOOLS_MIN_WINDOW + 1 })).toBe("right");
  });

  it("falls back to the sidebar on a phone, in a runtime window and in a single-surface layout mode", () => {
    expect(place({ phone: true })).toBe("left");
    expect(place({ runtimeWindow: true })).toBe("left");
    expect(place({ shell: false })).toBe("left");
    expect(place({ phone: true, open: false })).toBe("left");
    expect(place({ runtimeWindow: true, open: false })).toBe("left");
    expect(place({ shell: false, open: false })).toBe("left");
  });

  it("the sidebar fallback wins over a view filling the window", () => {
    expect(place({ fullStage: false, phone: true })).toBe("left");
    expect(place({ fullStage: false, shell: false })).toBe("left");
    expect(place({ fullStage: false, runtimeWindow: true })).toBe("left");
    expect(place({ fullStage: false, winW: TOOLS_MIN_WINDOW - 1 })).toBe("left");
  });

  it("is collapsed while one view fills the window, even when open", () => {
    expect(place({ fullStage: false, open: true })).toBe("collapsed");
    expect(place({ fullStage: false, open: false })).toBe("collapsed");
  });
});

describe("clampToolsWidth", () => {
  it("keeps a width inside the limits", () => {
    expect(clampToolsWidth(300)).toBe(300);
    expect(clampToolsWidth(TOOLS_MIN_W)).toBe(TOOLS_MIN_W);
    expect(clampToolsWidth(TOOLS_MAX_W)).toBe(TOOLS_MAX_W);
  });

  it("gives the default for anything that is not a finite number", () => {
    for (const bad of [undefined, null, "320", "", {}, [], true, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
      expect(clampToolsWidth(bad)).toBe(TOOLS_DEFAULT_W);
  });

  it("raises a width below the minimum and lowers one above the maximum", () => {
    expect(clampToolsWidth(TOOLS_MIN_W - 1)).toBe(TOOLS_MIN_W);
    expect(clampToolsWidth(0)).toBe(TOOLS_MIN_W);
    expect(clampToolsWidth(-500)).toBe(TOOLS_MIN_W);
    expect(clampToolsWidth(TOOLS_MAX_W + 1)).toBe(TOOLS_MAX_W);
    expect(clampToolsWidth(100000)).toBe(TOOLS_MAX_W);
  });

  it("rounds to a whole pixel", () => {
    expect(clampToolsWidth(300.4)).toBe(300);
    expect(clampToolsWidth(300.5)).toBe(301);
    expect(clampToolsWidth(TOOLS_MIN_W - 0.4)).toBe(TOOLS_MIN_W);
    expect(clampToolsWidth(TOOLS_MAX_W + 0.4)).toBe(TOOLS_MAX_W);
  });

  it("caps the width so the stage keeps its minimum in a small window", () => {
    // 900 wide, 200 of sidebar: 900 - 200 - 360 = 340 left for the column.
    expect(clampToolsWidth(500, 900, 200)).toBe(900 - 200 - TOOLS_STAGE_MIN);
    expect(clampToolsWidth(340, 900, 200)).toBe(340);
    expect(clampToolsWidth(341, 900, 200)).toBe(340);
    expect(clampToolsWidth(300, 900, 200)).toBe(300);
    // No sidebar given: the whole window minus the stage.
    expect(clampToolsWidth(TOOLS_MAX_W, 800)).toBe(800 - TOOLS_STAGE_MIN);
  });

  it("floors a fractional amount of room", () => {
    expect(clampToolsWidth(500, 900.9, 200)).toBe(340);
    expect(clampToolsWidth(500, 900, 200.5)).toBe(339);
  });

  it("a wide window does not lift the maximum", () => {
    expect(clampToolsWidth(9999, 5000, 0)).toBe(TOOLS_MAX_W);
    expect(clampToolsWidth(9999, TOOLS_MAX_W + TOOLS_STAGE_MIN, 0)).toBe(TOOLS_MAX_W);
    expect(clampToolsWidth(9999, TOOLS_MAX_W + TOOLS_STAGE_MIN - 1, 0)).toBe(TOOLS_MAX_W - 1);
  });

  it("never goes below the minimum, even when the window has no room", () => {
    expect(clampToolsWidth(400, 500, 300)).toBe(TOOLS_MIN_W);
    expect(clampToolsWidth(400, 0, 0)).toBe(TOOLS_MIN_W);
    expect(clampToolsWidth(400, 100, 5000)).toBe(TOOLS_MIN_W);
    expect(clampToolsWidth(10, 500, 300)).toBe(TOOLS_MIN_W);
    expect(clampToolsWidth("x", 500, 300)).toBe(TOOLS_MIN_W);
    // Exactly the minimum of room.
    expect(clampToolsWidth(400, TOOLS_MIN_W + TOOLS_STAGE_MIN, 0)).toBe(TOOLS_MIN_W);
  });

  it("the default is capped by a small window too", () => {
    expect(clampToolsWidth(undefined, 900, 280)).toBe(260);
  });
});

describe("isToolsSide", () => {
  it("accepts only left and right", () => {
    expect(isToolsSide("left")).toBe(true);
    expect(isToolsSide("right")).toBe(true);
    for (const bad of ["", "Left", "RIGHT", "top", "collapsed", null, undefined, 0, 1, true, {}, ["left"]])
      expect(isToolsSide(bad)).toBe(false);
  });
});

describe("hide and show side panels", () => {
  const state = (sidebarHidden: boolean, toolsOpen: boolean, memo: SidesState["memo"] = null): SidesState => ({ sidebarHidden, toolsOpen, memo });

  it("sidesHidden is true only when the sidebar is hidden and the panel is closed", () => {
    expect(sidesHidden({ sidebarHidden: true, toolsOpen: false })).toBe(true);
    expect(sidesHidden({ sidebarHidden: true, toolsOpen: true })).toBe(false);
    expect(sidesHidden({ sidebarHidden: false, toolsOpen: false })).toBe(false);
    expect(sidesHidden({ sidebarHidden: false, toolsOpen: true })).toBe(false);
  });

  it("hide puts both away and remembers what was showing", () => {
    expect(hideSidePanels(state(false, true))).toEqual({ sidebarHidden: true, toolsOpen: false, memo: { sidebarHidden: false, toolsOpen: true } });
    expect(hideSidePanels(state(false, false))).toEqual({ sidebarHidden: true, toolsOpen: false, memo: { sidebarHidden: false, toolsOpen: false } });
    expect(hideSidePanels(state(true, true))).toEqual({ sidebarHidden: true, toolsOpen: false, memo: { sidebarHidden: true, toolsOpen: true } });
  });

  it("hide replaces an older memo with what is showing now", () => {
    const next = hideSidePanels(state(false, true, { sidebarHidden: true, toolsOpen: true }));
    expect(next.memo).toEqual({ sidebarHidden: false, toolsOpen: true });
  });

  it("hide when already hidden gives back the same object", () => {
    const bare = state(true, false);
    expect(hideSidePanels(bare)).toBe(bare);
    const withMemo = state(true, false, { sidebarHidden: false, toolsOpen: false });
    expect(hideSidePanels(withMemo)).toBe(withMemo);
    expect(hideSidePanels(withMemo).memo).toEqual({ sidebarHidden: false, toolsOpen: false });
  });

  it("hide does not change the state it was given", () => {
    const before = state(false, true);
    hideSidePanels(before);
    expect(before).toEqual({ sidebarHidden: false, toolsOpen: true, memo: null });
  });

  it("show gives back exactly what was remembered and forgets it", () => {
    expect(showSidePanels(state(true, false, { sidebarHidden: false, toolsOpen: false }))).toEqual(state(false, false));
    expect(showSidePanels(state(true, false, { sidebarHidden: true, toolsOpen: true }))).toEqual(state(true, true));
    expect(showSidePanels(state(true, false, { sidebarHidden: false, toolsOpen: true }))).toEqual(state(false, true));
  });

  it("show with nothing remembered brings both back", () => {
    expect(showSidePanels(state(true, false))).toEqual(state(false, true));
    expect(showSidePanels(state(false, false))).toEqual(state(false, true));
    expect(showSidePanels(state(true, true))).toEqual(state(false, true));
  });

  it("show with a memo that was itself fully hidden brings both back", () => {
    expect(showSidePanels(state(true, false, { sidebarHidden: true, toolsOpen: false }))).toEqual(state(false, true));
  });

  it("show does not change the state or the memo it was given", () => {
    const memo = { sidebarHidden: false, toolsOpen: false };
    const before = state(true, false, memo);
    const after = showSidePanels(before);
    expect(before).toEqual({ sidebarHidden: true, toolsOpen: false, memo: { sidebarHidden: false, toolsOpen: false } });
    expect(after.memo).toBeNull();
  });

  it("hide then show is a round trip from every starting point", () => {
    for (const sidebarHidden of [false, true]) for (const toolsOpen of [false, true]) {
      const start = state(sidebarHidden, toolsOpen);
      const hidden = hideSidePanels(start);
      expect(sidesHidden(hidden)).toBe(true);
      const back = showSidePanels(hidden);
      expect(back.memo).toBeNull();
      if (sidebarHidden && !toolsOpen) {
        // Nothing was showing, so there is nothing to give back: "show" brings both.
        expect(hidden).toBe(start);
        expect(back).toEqual(state(false, true));
      } else {
        expect(back).toEqual(start);
      }
      expect(sidesHidden(back)).toBe(false);
    }
  });

  it("hiding twice keeps the first memory", () => {
    const once = hideSidePanels(state(false, false));
    const twice = hideSidePanels(once);
    expect(twice).toBe(once);
    expect(showSidePanels(twice)).toEqual(state(false, false));
  });
});

describe("the saved preference", () => {
  let store: Map<string, string>;
  const load = () => import("./toolsPanel");
  const env = { shell: true, fullStage: true, phone: false, runtimeWindow: false, winW: 1440 };

  beforeEach(() => {
    store = new Map();
    vi.resetModules();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("starts on the right, open, at the default width", async () => {
    const m = await load();
    expect(m.toolsSide.value).toBe("right");
    expect(m.toolsOpen.value).toBe(true);
    expect(m.toolsWidth.value).toBe(TOOLS_DEFAULT_W);
    expect(m.sidesMemo.value).toBeNull();
    expect(m.toolsResizing.value).toBe(false);
  });

  it("reads what was saved", async () => {
    store.set("mini.sidePanelSide", JSON.stringify("left"));
    store.set("mini.sidePanelOpen", JSON.stringify(false));
    store.set("mini.sidePanelWidth", JSON.stringify(412));
    const m = await load();
    expect(m.toolsSide.value).toBe("left");
    expect(m.toolsOpen.value).toBe(false);
    expect(m.toolsWidth.value).toBe(412);
  });

  it("ignores saved values that make no sense", async () => {
    store.set("mini.sidePanelSide", JSON.stringify("top"));
    store.set("mini.sidePanelOpen", JSON.stringify("nope"));
    store.set("mini.sidePanelWidth", JSON.stringify(99999));
    const m = await load();
    expect(m.toolsSide.value).toBe("right");
    expect(m.toolsOpen.value).toBe(true);
    expect(m.toolsWidth.value).toBe(TOOLS_MAX_W);
  });

  it("ignores saved text that is not JSON", async () => {
    store.set("mini.sidePanelSide", "left");
    store.set("mini.sidePanelOpen", "{");
    store.set("mini.sidePanelWidth", "wide");
    const m = await load();
    expect(m.toolsSide.value).toBe("right");
    expect(m.toolsOpen.value).toBe(true);
    expect(m.toolsWidth.value).toBe(TOOLS_DEFAULT_W);
  });

  it("works when storage throws", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("full"); },
    });
    const m = await load();
    expect(m.toolsSide.value).toBe("right");
    expect(() => { m.setToolsSide("left"); m.setToolsOpen(false); m.setToolsWidth(400); }).not.toThrow();
    expect(m.toolsSide.value).toBe("left");
    expect(m.toolsOpen.value).toBe(false);
    expect(m.toolsWidth.value).toBe(400);
  });

  it("setToolsSide saves the side", async () => {
    const m = await load();
    m.setToolsSide("left");
    expect(m.toolsSide.value).toBe("left");
    expect(store.get("mini.sidePanelSide")).toBe(JSON.stringify("left"));
    m.setToolsSide("right");
    expect(m.toolsSide.value).toBe("right");
    expect(store.get("mini.sidePanelSide")).toBe(JSON.stringify("right"));
  });

  it("setToolsSide ignores a side that is not one", async () => {
    const m = await load();
    m.setToolsSide("top" as never);
    expect(m.toolsSide.value).toBe("right");
    expect(store.has("mini.sidePanelSide")).toBe(false);
  });

  it("setToolsOpen saves open and closed", async () => {
    const m = await load();
    m.setToolsOpen(false);
    expect(m.toolsOpen.value).toBe(false);
    expect(store.get("mini.sidePanelOpen")).toBe("false");
    m.setToolsOpen(true);
    expect(m.toolsOpen.value).toBe(true);
    expect(store.get("mini.sidePanelOpen")).toBe("true");
  });

  it("setToolsWidth saves the clamped width", async () => {
    const m = await load();
    m.setToolsWidth(400);
    expect(m.toolsWidth.value).toBe(400);
    expect(store.get("mini.sidePanelWidth")).toBe("400");
    m.setToolsWidth(10);
    expect(m.toolsWidth.value).toBe(TOOLS_MIN_W);
    expect(store.get("mini.sidePanelWidth")).toBe(String(TOOLS_MIN_W));
    m.setToolsWidth(5000);
    expect(m.toolsWidth.value).toBe(TOOLS_MAX_W);
    m.setToolsWidth(500, 900, 200);
    expect(m.toolsWidth.value).toBe(340);
    expect(store.get("mini.sidePanelWidth")).toBe("340");
    m.setToolsWidth(Number.NaN);
    expect(m.toolsWidth.value).toBe(TOOLS_DEFAULT_W);
    expect(store.get("mini.sidePanelWidth")).toBe(String(TOOLS_DEFAULT_W));
  });

  it("a saved choice is there after a reload", async () => {
    const first = await load();
    first.setToolsSide("left");
    first.setToolsOpen(false);
    first.setToolsWidth(456);
    vi.resetModules();
    const second = await load();
    expect(second).not.toBe(first);
    expect(second.toolsSide.value).toBe("left");
    expect(second.toolsOpen.value).toBe(false);
    expect(second.toolsWidth.value).toBe(456);
  });

  it("toolsPlace stays in the sidebar until the frame registers", async () => {
    const m = await load();
    expect(m.toolsSide.value).toBe("right");
    expect(m.toolsOpen.value).toBe(true);
    expect(m.toolsPlace.value).toBe("left");
  });

  it("toolsPlace follows the frame once it registers", async () => {
    const m = await load();
    const now = { ...env };
    m.registerToolsEnv(() => now);
    expect(m.toolsPlace.value).toBe("right");
    m.setToolsOpen(false);
    expect(m.toolsPlace.value).toBe("collapsed");
    m.setToolsOpen(true);
    expect(m.toolsPlace.value).toBe("right");
    m.setToolsSide("left");
    expect(m.toolsPlace.value).toBe("left");
    m.setToolsSide("right");
    expect(m.toolsPlace.value).toBe("right");
  });

  it("toolsPlace reads the frame it was given", async () => {
    const m = await load();
    m.registerToolsEnv(() => ({ ...env, winW: TOOLS_MIN_WINDOW - 1 }));
    expect(m.toolsPlace.value).toBe("left");
    m.registerToolsEnv(() => ({ ...env, phone: true }));
    expect(m.toolsPlace.value).toBe("left");
    m.registerToolsEnv(() => ({ ...env, runtimeWindow: true }));
    expect(m.toolsPlace.value).toBe("left");
    m.registerToolsEnv(() => ({ ...env, shell: false }));
    expect(m.toolsPlace.value).toBe("left");
    m.registerToolsEnv(() => ({ ...env, fullStage: false }));
    expect(m.toolsPlace.value).toBe("collapsed");
    m.registerToolsEnv(() => ({ ...env, winW: TOOLS_MIN_WINDOW }));
    expect(m.toolsPlace.value).toBe("right");
  });

  it("toolsPlace follows signals the frame reads", async () => {
    const { signal } = await import("@preact/signals");
    const m = await load();
    const winW = signal(1440);
    m.registerToolsEnv(() => ({ ...env, winW: winW.value }));
    expect(m.toolsPlace.value).toBe("right");
    winW.value = 800;
    expect(m.toolsPlace.value).toBe("left");
    winW.value = 1200;
    expect(m.toolsPlace.value).toBe("right");
  });
});
