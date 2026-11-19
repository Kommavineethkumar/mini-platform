// The layout editor's shared model: validation, CSS, scope maths, history.
import { describe, expect, it } from "vitest";
import {
  LIMITS, appliesTo, areaCoverage, canRedo, canUndo, commit, countStore, emptyStore, frameScope, frameScopeAllows, inScope, isRegionId,
  newHistory, normalizeRect, overridesCss, parseStore, patchOverride, redo, regionSelector, sanitizeOverride, undo, withRegion,
} from "@mini/types/layoutEdit";

describe("region ids", () => {
  it("accepts shell, named and auto ids", () => {
    expect(isRegionId("shell.sidebar")).toBe(true);
    expect(isRegionId("composer")).toBe(true);
    expect(isRegionId("thread/header")).toBe(true);
    expect(isRegionId("auto:main>div:nth-of-type(2)>ul")).toBe(true);
  });
  it("rejects anything that could break out of a CSS rule", () => {
    for (const bad of ["", "off", "auto:a{b}", "auto:a;b", 'auto:a"b', "auto:a\\b", "auto:@import", "auto:a/*b", "a b", "a\"b", "x".repeat(401)]) expect(isRegionId(bad)).toBe(false);
  });
  it("builds selectors", () => {
    expect(regionSelector("composer")).toBe('[data-mini-region="composer"]');
    expect(regionSelector("auto:main>ul")).toBe("main>ul");
  });
});

describe("sanitizing", () => {
  it("clamps numbers and drops unknown keys", () => {
    expect(sanitizeOverride({ padding: { t: 999, l: -5 }, margin: { t: -999 }, gap: 12.34, radius: 1e9, evil: 1, bold: true })).toEqual({
      padding: { t: LIMITS.space.max, l: 0 }, margin: { t: LIMITS.margin.min }, gap: 12.3, radius: LIMITS.radius.max, bold: true,
    });
  });
  it("returns null for nothing usable", () => {
    expect(sanitizeOverride({})).toBeNull();
    expect(sanitizeOverride({ gap: "x", padding: "y", hidden: false })).toBeNull();
    expect(sanitizeOverride(null)).toBeNull();
  });
  it("parses a store defensively", () => {
    expect(parseStore(undefined)).toEqual(emptyStore());
    expect(parseStore({ v: 2 })).toEqual(emptyStore());
    const s = parseStore({
      v: 1, enabled: false, workspaces: ["w1", 5, ""], shell: { "shell.sidebar": { padding: { t: 4 } }, "bad id": { gap: 1 } },
      apps: { "dev.mini.agent": { composer: { hidden: true } }, "": { x: { gap: 1 } } }, sites: { "example.com": { "auto:main": { gap: 2 } }, "ev il": { "auto:a": { gap: 1 } } },
    });
    expect(s.enabled).toBe(false);
    expect(s.workspaces).toEqual(["w1"]);
    expect(Object.keys(s.shell)).toEqual(["shell.sidebar"]);
    expect(Object.keys(s.apps)).toEqual(["dev.mini.agent"]);
    expect(Object.keys(s.sites)).toEqual(["example.com"]);
    expect(countStore(s)).toBe(3);
  });
});

describe("applying", () => {
  it("is off for Original and for workspaces not chosen", () => {
    const s = { ...emptyStore(), workspaces: ["w1"] };
    expect(appliesTo(s, "w1")).toBe(true);
    expect(appliesTo(s, "w2")).toBe(false);
    expect(appliesTo(s, null)).toBe(false);
    expect(appliesTo({ ...s, workspaces: "all" }, null)).toBe(true);
    expect(appliesTo({ ...s, enabled: false, workspaces: "all" }, "w1")).toBe(false);
  });
});

describe("css", () => {
  it("writes important declarations keyed on the region", () => {
    const css = overridesCss({ composer: { padding: { t: 8, b: 8 }, gap: 6, radius: 12, border: 1 } });
    expect(css).toContain('html [data-mini-region="composer"]{');
    expect(css).toContain("padding-top:8px!important");
    expect(css).toContain("padding-bottom:8px!important");
    expect(css).toContain("gap:6px!important");
    expect(css).toContain("border-width:1px!important");
    expect(css).toContain("border-style:solid!important");
    expect(css).not.toContain("padding-left");
  });
  it("hides, orders and bolds", () => {
    expect(overridesCss({ a: { hidden: true, gap: 4 } })).toBe('html [data-mini-region="a"]{display:none!important}');
    expect(overridesCss({ a: { order: 2 } })).toContain("order:2!important");
    expect(overridesCss({ a: { bold: true } })).toContain("font-weight:700!important");
    expect(overridesCss({ a: { bold: false } })).toContain("font-weight:inherit!important");
  });
  it("skips invalid ids and uses the prefix", () => {
    expect(overridesCss({ "auto:a{x}": { gap: 1 }, "auto:main>ul": { gap: 2 } }, ".mini")).toBe(".mini main>ul{gap:2px!important}");
  });
});

describe("editing", () => {
  it("patches, merges sides and clears", () => {
    const a = patchOverride(undefined, { padding: { t: 4 } })!;
    const b = patchOverride(a, { padding: { l: 6 }, gap: 3 })!;
    expect(b).toEqual({ padding: { t: 4, l: 6 }, gap: 3 });
    expect(patchOverride(b, { padding: undefined, gap: undefined })).toBeNull();
  });
  it("sets and removes regions without mutating", () => {
    const o = { a: { gap: 1 } };
    const n = withRegion(o, "b", { gap: 2 });
    expect(Object.keys(o)).toEqual(["a"]);
    expect(Object.keys(n)).toEqual(["a", "b"]);
    expect(Object.keys(withRegion(n, "a", null))).toEqual(["b"]);
  });
  it("undoes and redoes, and redo is cleared by a new edit", () => {
    let h = newHistory(0);
    h = commit(commit(h, 1), 2);
    expect(canUndo(h)).toBe(true);
    h = undo(h); expect(h.present).toBe(1);
    expect(canRedo(h)).toBe(true);
    h = redo(h); expect(h.present).toBe(2);
    h = undo(undo(h)); expect(h.present).toBe(0);
    h = commit(h, 9); expect(canRedo(h)).toBe(false);
    expect(undo(newHistory(1)).present).toBe(1);
    const same = commit(h, h.present); expect(same).toBe(h);
  });
});

describe("scope", () => {
  const area = { x: 100, y: 100, w: 200, h: 100 };
  it("includes regions that only touch an area", () => {
    expect(inScope({ kind: "area", rect: area }, { x: 250, y: 150, w: 400, h: 40 })).toBe(true);
    expect(inScope({ kind: "area", rect: area }, { x: 301, y: 150, w: 40, h: 40 })).toBe(false);
    expect(inScope({ kind: "all" }, { x: -999, y: 0, w: 1, h: 1 })).toBe(true);
  });
  it("labels coverage", () => {
    expect(areaCoverage(area, { x: 120, y: 120, w: 10, h: 10 })).toBe("full");
    expect(areaCoverage(area, { x: 250, y: 120, w: 100, h: 10 })).toBe("partial");
    expect(areaCoverage(area, { x: 0, y: 0, w: 10, h: 10 })).toBe("none");
  });
  it("normalises a rectangle dragged up and left", () => {
    expect(normalizeRect({ x: 50, y: 50, w: -20, h: -10 })).toEqual({ x: 30, y: 40, w: 20, h: 10 });
  });
  it("tells each frame the scope in its own coordinates", () => {
    const frame = { x: 300, y: 50, w: 500, h: 400 };
    expect(frameScope({ kind: "all" }, "v1", frame)).toEqual({ kind: "all" });
    expect(frameScope({ kind: "pane", itemId: "v1" }, "v1", frame)).toEqual({ kind: "all" });
    expect(frameScope({ kind: "pane", itemId: "v2" }, "v1", frame)).toEqual({ kind: "none" });
    const s = frameScope({ kind: "area", rect: { x: 250, y: 100, w: 200, h: 100 } }, "v1", frame);
    expect(s).toEqual({ kind: "rect", rect: { x: -50, y: 50, w: 200, h: 100 } });
    expect(frameScopeAllows(s, { x: 0, y: 60, w: 30, h: 30 })).toBe(true);
    expect(frameScopeAllows(s, { x: 200, y: 60, w: 30, h: 30 })).toBe(false);
    expect(frameScope({ kind: "area", rect: { x: 0, y: 0, w: 100, h: 100 } }, "v1", frame)).toEqual({ kind: "none" });
  });
});
