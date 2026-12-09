// @vitest-environment happy-dom
// Gravity (lab `labs.gravity`): with the lab off the recorder leaves nothing running (no clock, no listener), and turning it off stops what it started.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { floated, resetGravityForTest, wireGravity } from "../../state/gravity";
import { labGravity, resetLabsForTest } from "../../state/labs";

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetLabsForTest();
  resetGravityForTest();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the recorder's clock and listeners follow the switch", () => {
  it("starts no timer and no visibility listener while the lab is off", () => {
    const add = vi.spyOn(document, "addEventListener");
    const base = vi.getTimerCount();
    wireGravity();
    expect(vi.getTimerCount()).toBe(base);
    expect(add.mock.calls.filter(([type]) => type === "visibilitychange")).toHaveLength(0);
  });

  it("starts them when the lab is switched on and removes them again when it is switched off", () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    const base = vi.getTimerCount();
    wireGravity();
    act(() => { labGravity.value = true; });
    expect(vi.getTimerCount()).toBeGreaterThan(base);
    const added = add.mock.calls.filter(([type]) => type === "visibilitychange").length;
    expect(added).toBeGreaterThan(0);
    act(() => { labGravity.value = false; });
    expect(vi.getTimerCount()).toBe(base);
    expect(remove.mock.calls.filter(([type]) => type === "visibilitychange")).toHaveLength(added);
  });

  it("drops a pending cue when the lab is switched off", () => {
    wireGravity();
    act(() => { labGravity.value = true; });
    floated.value = new Set(["a"]);
    act(() => { labGravity.value = false; });
    expect(floated.value.size).toBe(0);
  });
});
