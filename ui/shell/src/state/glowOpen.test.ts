// @vitest-environment happy-dom
// An app asks that the pane it opens arrives with the light (`openView` with `arrive: "glow"`). Another app's view comes
// back from the host as an open of its own, so the ask waits here for it: used once, only by that view, and not for long.
import { beforeEach, describe, expect, it } from "vitest";
import type { InstalledApp } from "@mini/types";
import { GLOW_ASK_MS, GLOW_PANE_MS, expectGlowOpen, noteGlowPane, resetGlowOpen, takeGlowAsk, takeGlowPane } from "./glowOpen";
import { CORE, type ShellLayout } from "./layout";
import { apps, focusedId, layout, openView } from "./store";

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes";
const app = (id: string) => ({ id, version: "1", enabled: true, manifest: { name: id, version: "1", capabilities: [], views: [{ id: "main", slots: ["full-page", "pane"], default: "full-page" }, { id: "side", slots: ["sidebar-panel", "pane"] }] } }) as unknown as InstalledApp;
const chat = { id: "chat", appId: CORE, viewId: "requests", slot: "pane" as const };
const split = (): ShellLayout => ({ mode: 2, items: [chat] });

beforeEach(() => { resetGlowOpen(); apps.value = [app(CANVAS), app(NOTES)]; layout.value = split(); focusedId.value = "chat"; });

describe("the ask that waits for the host's open", () => {
  it("is used once", () => {
    expectGlowOpen(CANVAS, "main", 0);
    expect(takeGlowAsk(CANVAS, "main", 10)).toBe(true);
    expect(takeGlowAsk(CANVAS, "main", 11)).toBe(false);
  });
  it("is not used by another app or another view of the same app", () => {
    expectGlowOpen(CANVAS, "main", 0);
    expect(takeGlowAsk(NOTES, "main", 1)).toBe(false);
    expect(takeGlowAsk(CANVAS, "side", 1)).toBe(false);
    expect(takeGlowAsk(CANVAS, undefined, 1)).toBe(false);
    expect(takeGlowAsk(CANVAS, "main", 1)).toBe(true);
  });
  it("is gone after a while, and at once when the host refused the open", () => {
    expectGlowOpen(CANVAS, "main", 0);
    expect(takeGlowAsk(CANVAS, "main", GLOW_ASK_MS + 1)).toBe(false);
    const drop = expectGlowOpen(CANVAS, "main", 0);
    drop();
    expect(takeGlowAsk(CANVAS, "main", 1)).toBe(false);
  });
});

describe("the pane that arrives with it", () => {
  it("is told once, and only while the open is fresh", () => {
    noteGlowPane("a", 0);
    expect(takeGlowPane("b", 1)).toBe(false);
    expect(takeGlowPane("a", 1)).toBe(true);
    expect(takeGlowPane("a", 1)).toBe(false);
    noteGlowPane("a", 0);
    expect(takeGlowPane("a", GLOW_PANE_MS + 1)).toBe(false);
  });
});

describe("openView", () => {
  it("marks the new pane of an open that asked for the light", () => {
    const id = openView({ appId: CANVAS, viewId: "main", slot: "pane", arrive: "glow" });
    expect(id && takeGlowPane(id)).toBe(true);
  });
  it("marks it through the host too: the ask is taken by the open that comes back, and by no later one", () => {
    expectGlowOpen(CANVAS, "main");
    const other = openView({ appId: NOTES, viewId: "main", slot: "pane" });
    expect(other && takeGlowPane(other)).toBe(false);
    layout.value = split();
    const id = openView({ appId: CANVAS, viewId: "main", slot: "pane" });
    expect(id && takeGlowPane(id)).toBe(true);
    layout.value = split();
    const again = openView({ appId: CANVAS, viewId: "main", slot: "pane" });
    expect(again && takeGlowPane(again)).toBe(false);
  });
  it("marks nothing for a view that is already open, and the ask is spent", () => {
    layout.value = { mode: 2, items: [chat, { id: "board", appId: CANVAS, viewId: "main", slot: "pane" }] };
    expectGlowOpen(CANVAS, "main");
    expect(openView({ appId: CANVAS, viewId: "main", slot: "pane" })).toBe("board");
    expect(takeGlowPane("board")).toBe(false);
    expect(takeGlowAsk(CANVAS, "main")).toBe(false);
  });
  it("comes beside the pane in front instead of taking its place, also when it is the only one; an open the person made still replaces", () => {
    layout.value = { mode: 1, items: [chat] };
    expectGlowOpen(CANVAS, "main");
    const id = openView({ appId: CANVAS, viewId: "main", slot: "pane" });
    expect(layout.value.mode).toBe(2);
    expect(layout.value.items.map((i) => i.id)).toEqual(["chat", id]);
    layout.value = { mode: 1, items: [chat] };
    openView({ appId: CANVAS, viewId: "main", slot: "pane" });
    expect(layout.value.mode).toBe(1);
    expect(layout.value.items.map((i) => i.appId)).toEqual([CANVAS]);
  });
  it("does the same for a view that fills the page by default, when nobody asked for a place", () => {
    layout.value = { mode: 1, items: [chat] };
    expectGlowOpen(CANVAS, "main");
    const id = openView({ appId: CANVAS, viewId: "main" });
    expect(layout.value).toMatchObject({ mode: 2, items: [{ id: "chat" }, { id }] });
    layout.value = { mode: 1, items: [chat] };
    openView({ appId: CANVAS, viewId: "main" });
    expect(layout.value.items.map((i) => i.appId)).toEqual([CANVAS]);
  });
  it("marks nothing in the side panel, which is no pane", () => {
    const id = openView({ appId: CANVAS, viewId: "side", slot: "sidebar-panel", arrive: "glow" });
    expect(id && takeGlowPane(id)).toBe(false);
  });
});
