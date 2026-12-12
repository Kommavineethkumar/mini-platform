// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { BAND_DOCK_ID, BAND_DOCK_MAX_H, BAND_DOCK_MIN_H, bandDock, bandDockItem, clearBandDock, foldBandDock, parseBandDock, setBandDock, sizeBandDock } from "./bandDock";

beforeEach(() => { clearBandDock(); });

const stored = () => JSON.parse(localStorage.getItem("mini.shell.bandDock") ?? "null");

describe("parseBandDock", () => {
  it("keeps a valid view, its params and its title", () => {
    expect(parseBandDock({ appId: "dev.mini.browser", viewId: "main", params: { url: "https://example.com/a" }, title: " Scores ", extra: 1 }))
      .toEqual({ appId: "dev.mini.browser", viewId: "main", params: { url: "https://example.com/a" }, title: "Scores" });
  });
  it("refuses shell pages, bad ids and oversized params", () => {
    for (const bad of [null, [], "x", {}, { appId: "core", viewId: "settings" }, { appId: "a b", viewId: "v" }, { appId: "a", viewId: "" }, { appId: "a", viewId: "v", params: { s: "x".repeat(7000) } }])
      expect(parseBandDock(bad)).toBeNull();
  });
});

describe("the docked view", () => {
  it("holds one view at a time and remembers it", () => {
    expect(setBandDock({ appId: "a", viewId: "v", params: { n: 1 } })).toBe(true);
    expect(setBandDock({ appId: "b", viewId: "v" })).toBe(false);
    expect(bandDock.value).toEqual({ appId: "a", viewId: "v", params: { n: 1 } });
    expect(stored()).toEqual({ appId: "a", viewId: "v", params: { n: 1 } });
    expect(bandDockItem(bandDock.value ?? { appId: "none", viewId: "none" })).toEqual({ id: BAND_DOCK_ID, appId: "a", viewId: "v", slot: "pane", params: { n: 1 } });
  });
  it("keeps a height inside the allowed range", () => {
    expect(parseBandDock({ appId: "a", viewId: "v", height: 260.4 })?.height).toBe(260);
    expect(parseBandDock({ appId: "a", viewId: "v", height: 5 })?.height).toBe(BAND_DOCK_MIN_H);
    expect(parseBandDock({ appId: "a", viewId: "v", height: "tall" })?.height).toBeUndefined();
    setBandDock({ appId: "a", viewId: "v" });
    sizeBandDock(410, false);
    expect(bandDock.value?.height).toBe(410);
    expect(stored().height).toBeUndefined();
    sizeBandDock(9999);
    expect(bandDock.value?.height).toBe(BAND_DOCK_MAX_H);
    expect(stored().height).toBe(BAND_DOCK_MAX_H);
    foldBandDock(true);
    expect(bandDock.value?.height).toBe(BAND_DOCK_MAX_H);
  });
  it("folds, unfolds and clears", () => {
    setBandDock({ appId: "a", viewId: "v", folded: true });
    expect(bandDock.value?.folded).toBeUndefined();
    foldBandDock(true);
    expect(bandDock.value?.folded).toBe(true);
    expect(stored().folded).toBe(true);
    foldBandDock(false);
    expect(bandDock.value?.folded).toBeUndefined();
    clearBandDock();
    expect(bandDock.value).toBeNull();
    expect(localStorage.getItem("mini.shell.bandDock")).toBeNull();
  });
});
