import { describe, expect, it, vi } from "vitest";

// Seam.tsx imports the store and the panes; only its pure maths is under test here.
vi.mock("../../state/store", () => ({ layout: { value: { mode: 1, items: [] } }, setLayout: () => {} }));
vi.mock("../Panes", () => ({ resizing: { value: false } }));

const { clampShare, keyShare, seamShare, shareLimits } = await import("./Seam");

const MIN = 280;

describe("seamShare", () => {
  it("is 50 for an even pair", () => { expect(seamShare(400, 400)).toBe(50); });
  it("rounds an uneven pair", () => { expect(seamShare(600, 400)).toBe(60); expect(seamShare(1, 2)).toBe(33); });
  it("is 50 for an empty pair", () => { expect(seamShare(0, 0)).toBe(50); });
});

describe("clampShare", () => {
  it("keeps a share inside 28-72 on a wide pair", () => {
    expect(clampShare(10, 1000, MIN)).toBe(28);
    expect(clampShare(95, 1000, MIN)).toBe(72);
    expect(clampShare(60, 1000, MIN)).toBe(60);
  });
  it("a pair narrower than twice the minimum still moves within 28-72", () => {
    expect(clampShare(10, 400, MIN)).toBe(28);
    expect(clampShare(95, 400, MIN)).toBe(72);
    expect(clampShare(40, 400, MIN)).toBe(40);
  });
  it("a wide pair keeps the minimum pane on both sides", () => {
    expect(clampShare(0, 700, MIN)).toBe(40);
    expect(clampShare(100, 700, MIN)).toBe(60);
    expect(shareLimits(560, MIN)).toEqual([50, 50]);
  });
});

describe("keyShare", () => {
  it("side by side: Left and Right move it, Up and Down are left alone", () => {
    expect(keyShare("ArrowLeft", false, 50)).toBe(46);
    expect(keyShare("ArrowRight", false, 50)).toBe(54);
    expect(keyShare("ArrowUp", false, 50)).toBeNull();
    expect(keyShare("ArrowDown", false, 50)).toBeNull();
  });
  it("stacked: Up and Down move it, Left and Right are left alone", () => {
    expect(keyShare("ArrowUp", true, 50)).toBe(46);
    expect(keyShare("ArrowDown", true, 50)).toBe(54);
    expect(keyShare("ArrowLeft", true, 50)).toBeNull();
    expect(keyShare("ArrowRight", true, 50)).toBeNull();
  });
  it("Home and End go to the ends, and other keys are ignored", () => {
    expect(clampShare(keyShare("Home", false, 50) ?? 50, 1000, MIN)).toBe(28);
    expect(clampShare(keyShare("End", true, 50) ?? 50, 1000, MIN)).toBe(72);
    expect(keyShare("a", false, 50)).toBeNull();
  });
});
