import { describe, expect, it, vi } from "vitest";
import { reducePick, shownCurrent, type Pressed } from "./useCurrent";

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
