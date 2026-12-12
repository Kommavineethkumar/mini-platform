// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { reducePick, shownCurrent, storeCurrent, type Pressed } from "./useCurrent";
import type { SbEntry } from "../../state/sidebarModel";

// useCurrent.ts reaches the store through sidebar/commands; only its pure decisions are tested here.
vi.mock("../sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

describe("shownCurrent", () => {
  const keys = ["a", "b", "c"];
  it("is the store's current with nothing pressed", () => {
    expect(shownCurrent(null, keys, "a")).toBe("a");
    expect(shownCurrent(null, keys, null)).toBeNull();
  });
  it("is the pressed title while it is still listed", () => {
    expect(shownCurrent({ key: "b", id: 1 }, keys, "a")).toBe("b");
  });
  it("is the store's current when the pressed title is gone", () => {
    expect(shownCurrent({ key: "z", id: 1 }, keys, "a")).toBe("a");
  });
});

describe("reducePick", () => {
  const p: Pressed = { key: "b", id: 1 };
  it("a press shows the pressed title", () => {
    expect(reducePick(null, { type: "press", key: "b", id: 1 })).toEqual(p);
  });
  it("a change of the store's current (or the app) clears it", () => {
    expect(reducePick(p, { type: "store" })).toBeNull();
  });
  it("a failed command clears it", () => {
    expect(reducePick(p, { type: "settled", id: 1, ok: false })).toBeNull();
  });
  it("a command that worked keeps it until the store follows or the wait runs out", () => {
    expect(reducePick(p, { type: "settled", id: 1, ok: true })).toEqual(p);
    expect(reducePick(p, { type: "expired", id: 1 })).toBeNull();
  });
  it("an older press's answer or wait leaves a newer press alone", () => {
    const newer: Pressed = { key: "c", id: 2 };
    expect(reducePick(newer, { type: "settled", id: 1, ok: false })).toBe(newer);
    expect(reducePick(newer, { type: "expired", id: 1 })).toBe(newer);
  });
});

describe("storeCurrent", () => {
  const B = "dev.mini.browser";
  const row = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: id, ...extra }) as SbEntry;
  const pane = (id: string, appId = B) => ({ id, appId });
  it("is the selected row when there is one", () => {
    const rows = [row("a", { state: { active: true } }), row("b", { selected: true })];
    expect(storeCurrent(rows, B, [pane("v1")])?.id).toBe("b");
  });
  it("is the active row whose owner is a view no longer on screen, when the app shows in one pane", () => {
    const rows = [row("a", { state: { active: true }, ownerInstance: "v_gone" }), row("b")];
    expect(storeCurrent(rows, B, [pane("v1"), pane("v2", "dev.mini.notes")])?.id).toBe("a");
  });
  it("is nothing when another pane on screen owns the active row", () => {
    const rows = [row("a", { state: { active: true }, ownerInstance: "v2" })];
    expect(storeCurrent(rows, B, [pane("v1"), pane("v2", "dev.mini.notes")])).toBeUndefined();
  });
  it("is nothing when the app shows in two panes (the row cannot say which)", () => {
    const rows = [row("a", { state: { active: true } })];
    expect(storeCurrent(rows, B, [pane("v1"), pane("v2")])).toBeUndefined();
  });
});
